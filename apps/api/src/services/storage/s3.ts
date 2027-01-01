import type { Readable } from 'node:stream';

import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, type PutObjectCommandInput, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { v4 as uuidv4 } from 'uuid';

import type { ConfigurationSource } from '@config/configuration';
import { buildCsvObjectKey, PORTFOLIO_CSV_MAX_UPLOAD_SIZE_BYTES } from '@service/account/csv-upload-boundary.service';
import { IS_PROD } from '@utils/constants';
import { FeatureDisabledError } from '@utils/errors';

export interface StorageConfig {
  accessKeyId: string;
  /** One bucket for every kind of file. `null` keeps the hosted instance's per-purpose AWS buckets. */
  bucket: null | string;
  /** S3-compatible endpoint the API talks to (MinIO, Garage, R2, B2...). `null` is AWS. */
  endpoint: null | string;
  forcePathStyle: boolean;
  /** Endpoint the *browser* reaches, for presigned uploads and object URLs. Defaults to `endpoint`. */
  publicEndpoint: null | string;
  region: string;
  secretAccessKey: string;
}

const read = (env: ConfigurationSource, key: string): null | string => env[key]?.trim() || null;

/**
 * File storage (CSV imports, receipt images), from the environment. Any S3-compatible store
 * works; without credentials the features that upload files report themselves disabled.
 *
 * With only `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` set this is the hosted instance's AWS
 * setup, unchanged. `S3_ENDPOINT` points at another store (path-style addressing unless
 * `S3_FORCE_PATH_STYLE=false`), `S3_PUBLIC_ENDPOINT` is the address browsers upload to when the
 * API reaches the store on an internal hostname, and `S3_BUCKET` holds everything in one bucket.
 */
export class S3Service {
  private readonly config: null | StorageConfig;

  private readonly CSV_UPLOAD_URL_TTL_SECONDS = 15 * 60;
  private internalClient: S3Client | undefined;
  private publicClient: S3Client | undefined;

  constructor(env: ConfigurationSource = process.env) {
    this.config = resolveStorageConfig(env);
  }

  async deleteObject(bucket: string, key: string): Promise<void> {
    await this.client().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  async generatePresignedUrlForAccountCsv(accountKey: number, bankName: string): Promise<{ key: string; presignedUrl: string }> {
    const objectKey = buildCsvObjectKey({ maxLength: 170, name: bankName, prefix: `account-${accountKey}-`, uniqueId: uuidv4() });
    const presignedUrl = await this.generatePresignedUrl(
      this.getAccountCsvBucketName(),
      objectKey,
      'text/csv',
    );
    return { key: objectKey, presignedUrl };
  }

  /**
   * A link to PUT one PDF statement of exactly `contentLength` bytes to, for an import on
   * `accountKey`. The length and type are signed, so a larger file than the one announced (and
   * checked against the statement size limit) is refused by the store itself.
   */
  async generatePresignedUrlForAccountPdf(accountKey: number, contentLength: number): Promise<{ key: string; presignedUrl: string }> {
    const objectKey = `account-${accountKey}-statement-${uuidv4()}.pdf`;
    const presignedUrl = await this.generatePresignedUploadUrl(this.getAccountCsvBucketName(), objectKey, { contentLength, contentType: 'application/pdf', expiresInSeconds: this.CSV_UPLOAD_URL_TTL_SECONDS });
    return { key: objectKey, presignedUrl };
  }

  async generatePresignedUrlForPortfolioCsv(portfolioKey: number, exchangeName: string, importToken?: string): Promise<{ key: string; presignedUrl: string }> {
    const uniqueId = importToken ? `${importToken}-${uuidv4()}` : uuidv4();
    const objectKey = buildCsvObjectKey({ maxLength: 200, name: exchangeName, prefix: `portfolio-${portfolioKey}-`, uniqueId });
    const presignedUrl = await this.generatePresignedUrl(
      this.getPortfolioCsvBucketName(),
      objectKey,
      'text/csv',
    );
    return { key: objectKey, presignedUrl };
  }

  async generatePresignedUrlForPortfolioImportSessionCsv(input: { importSessionId: number; portfolioId: number; token: string }): Promise<{ key: string; maxUploadSizeBytes: number; presignedUrl: string; uploadHeaders: Record<string, string>; uploadMethod: 'PUT'; }> {
    if (
      !Number.isSafeInteger(input.portfolioId) ||
      input.portfolioId <= 0 ||
      !Number.isSafeInteger(input.importSessionId) ||
      input.importSessionId <= 0 ||
      !/^[a-f0-9]{32}$/.test(input.token)
    ) {
      throw new Error('Invalid portfolio import session upload key input');
    }

    const objectKey = `portfolio-import-sessions/${input.portfolioId}/${input.importSessionId}/${input.token}.csv`;
    const presignedUrl = await this.generatePresignedUrl(this.getPortfolioCsvBucketName(), objectKey, 'text/csv');
    return { key: objectKey, maxUploadSizeBytes: PORTFOLIO_CSV_MAX_UPLOAD_SIZE_BYTES, presignedUrl, uploadHeaders: { 'Content-Type': 'text/csv' }, uploadMethod: 'PUT' };
  }

  getAccountCsvBucketName(): string {
    return this.config?.bucket ?? `account-transactions-excel-${IS_PROD ? 'prod' : 'dev'}`;
  }

  getFilesBucketName(): string {
    return this.config?.bucket ?? `wondermoney-files-${IS_PROD ? 'prod' : 'dev'}`;
  }

  async getObjectBuffer(bucket: string, key: string): Promise<Buffer> {
    const response = await this.client().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const body: undefined | { text?: () => Promise<string>; transformToByteArray?: () => Promise<Uint8Array>; } = response.Body;
    if (!body) return Buffer.alloc(0);
    if (typeof body.transformToByteArray === 'function') return Buffer.from(await body.transformToByteArray());
    const chunks: Buffer[] = [];
    for await (const chunk of body as AsyncIterable<Buffer | string | Uint8Array>) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks);
  }

  /**
   * A short-lived link that downloads an object as `fileName`, signed for the endpoint browsers
   * reach. Used for data exports, which are private: the link is the only way in.
   */
  async generatePresignedDownloadUrl(bucket: string, key: string, fileName: string, expiresInSeconds: number): Promise<string> {
    const command = new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentDisposition: `attachment; filename="${fileName.replace(/["\\\r\n]/gu, '')}"` });
    return getSignedUrl(this.presignClient(), command, { expiresIn: expiresInSeconds });
  }

  /**
   * A short-lived link that shows an object inline in the browser (an image or a PDF), signed
   * for the endpoint browsers reach. Transaction attachments are private: the link is the only
   * way in, and it expires in minutes.
   */
  async generatePresignedViewUrl(bucket: string, key: string, contentType: string, expiresInSeconds: number): Promise<string> {
    const command = new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentDisposition: 'inline', ResponseContentType: contentType });
    return getSignedUrl(this.presignClient(), command, { expiresIn: expiresInSeconds });
  }

  /**
   * A short-lived link a browser PUTs one file of exactly `contentLength` bytes to, signed for the
   * endpoint browsers reach. Used for restore uploads, which are private.
   */
  async generatePresignedUploadUrl(bucket: string, key: string, options: { contentLength: number; contentType: string; expiresInSeconds: number }): Promise<string> {
    const command = new PutObjectCommand({ Bucket: bucket, ContentLength: options.contentLength, ContentType: options.contentType, Key: key });
    return getSignedUrl(this.presignClient(), command, { expiresIn: options.expiresInSeconds, signableHeaders: new Set(['content-length', 'content-type']) });
  }

  async getObjectSize(bucket: string, key: string): Promise<number | undefined> {
    const response = await this.client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return response.ContentLength ?? undefined;
  }

  async getObjectText(bucket: string, key: string): Promise<string> {
    const response = await this.client().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const body: undefined | { text?: () => Promise<string>; transformToString?: () => Promise<string>; } = response.Body;
    if (!body) return '';
    if (typeof body.transformToString === 'function') return body.transformToString();
    if (typeof body.text === 'function') return body.text();
    const stream = body as unknown as AsyncIterable<Buffer | string | Uint8Array>;
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks).toString('utf8');
  }

  getPortfolioCsvBucketName(): string {
    return this.config?.bucket ?? `portfolios-csv-${IS_PROD ? 'prod' : 'dev'}`;
  }

  isEnabled(): boolean {
    return this.config !== null;
  }

  async uploadFile(bucket: string, key: string, content: Buffer | string, contentType?: string): Promise<string> {
    const params: PutObjectCommandInput = {
      Body: content,
      Bucket: bucket,
      Key: key,
    };
    if (contentType) {
      params.ContentType = contentType;
    }
    await this.client().send(new PutObjectCommand(params));
    const { publicEndpoint, region } = this.requireConfig();
    return publicEndpoint ? `${publicEndpoint}/${bucket}/${key}` : `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
  }

  /** Upload a stream of known length (a file on disk) without reading it into memory. */
  async uploadStream(bucket: string, key: string, body: Readable, contentLength: number, contentType: string): Promise<void> {
    await this.client().send(new PutObjectCommand({ Body: body, Bucket: bucket, ContentLength: contentLength, ContentType: contentType, Key: key }));
  }

  /** The client the API itself uses. */
  private buildClient(endpoint: null | string): S3Client {
    const config = this.requireConfig();
    return new S3Client({
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      forcePathStyle: config.forcePathStyle,
      region: config.region,
      // Since 3.729 the SDK adds a CRC32 checksum to every PutObject by default. In a presigned
      // URL that checksum is computed over the empty body at signing time, so the store rejects
      // the browser's real upload (BadDigest). Send checksums only where an operation needs one.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      ...(endpoint ? { endpoint } : {}),
    });
  }

  private client(): S3Client {
    this.internalClient ??= this.buildClient(this.requireConfig().endpoint);
    return this.internalClient;
  }

  /**
   * The client presigned URLs are signed for. A signature covers the host, so a URL the browser
   * will use must be signed for the public endpoint, not the internal one the API reaches.
   */
  private async generatePresignedUrl(
    bucketName: string,
    objectKey: string,
    contentType?: string,
    expiration = this.CSV_UPLOAD_URL_TTL_SECONDS,
  ): Promise<string> {
    const bucketParams: PutObjectCommandInput = {
      Bucket: bucketName,
      Key: objectKey,
    };
    if (contentType) {
      bucketParams.ContentType = contentType;
    }
    // Create a command to put the object in the S3 bucket.
    const command = new PutObjectCommand(bucketParams);
    // Create the presigned URL.
    const signedUrl = await getSignedUrl(this.presignClient(), command, {
      expiresIn: expiration,
    });
    return signedUrl;
  }

  private presignClient(): S3Client {
    const config = this.requireConfig();
    if (config.publicEndpoint === config.endpoint) return this.client();
    this.publicClient ??= this.buildClient(config.publicEndpoint);
    return this.publicClient;
  }

  private requireConfig(): StorageConfig {
    if (!this.config) throw new FeatureDisabledError('File storage');
    return this.config;
  }
}

export function resolveStorageConfig(env: ConfigurationSource = process.env): null | StorageConfig {
  const accessKeyId = read(env, 'AWS_ACCESS_KEY_ID');
  const secretAccessKey = read(env, 'AWS_SECRET_ACCESS_KEY');
  if (!accessKeyId || !secretAccessKey) return null;
  const endpoint = read(env, 'S3_ENDPOINT')?.replace(/\/+$/u, '') ?? null;
  return {
    accessKeyId,
    bucket: read(env, 'S3_BUCKET'),
    endpoint,
    forcePathStyle: endpoint !== null && read(env, 'S3_FORCE_PATH_STYLE') !== 'false',
    publicEndpoint: read(env, 'S3_PUBLIC_ENDPOINT')?.replace(/\/+$/u, '') ?? endpoint,
    region: read(env, 'S3_REGION') ?? (endpoint ? 'us-east-1' : 'eu-west-2'),
    secretAccessKey,
  };
}

// Create Singleton
const s3Service = new S3Service();
export default s3Service;

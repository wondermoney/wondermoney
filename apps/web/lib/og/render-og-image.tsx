import { readFile } from "node:fs/promises";
import path from "node:path";

import { ImageResponse } from "next/og";

import { DEFAULT_INSTANCE_NAME, isDefaultInstanceName } from "@/lib/instance-name";

const OG_IMAGE_WIDTH = 1200;
const OG_IMAGE_HEIGHT = 630;

const COLORS = {
  accent: "#6044b5",
  background: "#FFFFFF",
  headline: "#171717",
  label: "#8A8A8A",
} as const;

type OgImageAssets = {
  fontBold: Buffer;
  fontRegular: Buffer;
  logoDataUri: string;
};

/**
 * The files the image is drawn with, relative to the app's directory (the working directory of
 * `next dev`, `next start`, the standalone server and a Vercel function alike). The two Geist
 * weights are kept in the app rather than read from the `geist` package: with the hoisted
 * install that package sits in the repository's `node_modules`, outside the app, where neither
 * the working directory nor the route's file trace reaches it. `next.config.ts` adds these
 * paths to the route's trace (`outputFileTracingIncludes`).
 */
export const OG_IMAGE_ASSET_FILES = {
  fontBold: "lib/og/fonts/Geist-Bold.ttf",
  fontRegular: "lib/og/fonts/Geist-Regular.ttf",
  logo: "public/logo.png",
} as const;

let assetsPromise: Promise<OgImageAssets> | null = null;

async function readAssets(): Promise<OgImageAssets> {
  const read = (file: string) => readFile(path.join(process.cwd(), file));
  const [fontRegular, fontBold, logoBuffer] = await Promise.all([
    read(OG_IMAGE_ASSET_FILES.fontRegular),
    read(OG_IMAGE_ASSET_FILES.fontBold),
    read(OG_IMAGE_ASSET_FILES.logo),
  ]);
  return {
    fontBold,
    fontRegular,
    logoDataUri: `data:image/png;base64,${logoBuffer.toString("base64")}`,
  };
}

/**
 * The fonts and logo, read once per server instance. A failed read is not kept: the next image
 * tries again, instead of every image failing until the instance restarts.
 */
export function loadOgImageAssets(): Promise<OgImageAssets> {
  assetsPromise ??= readAssets().catch((error: unknown) => {
    assetsPromise = null;
    throw error;
  });
  return assetsPromise;
}

export type OgImageContent = {
  accent?: string;
  eyebrow?: string;
  headline: string;
  /** A renamed instance gets its name in place of the WonderMoney wordmark. */
  instanceName?: string;
};

export async function buildOgImageResponse({
  accent,
  eyebrow,
  headline,
  instanceName = DEFAULT_INSTANCE_NAME,
}: OgImageContent) {
  const assets = await loadOgImageAssets();

  return new ImageResponse(
    (
      <div
        style={{
          backgroundColor: COLORS.background,
          display: "flex",
          flexDirection: "column",
          fontFamily: "Geist",
          height: OG_IMAGE_HEIGHT,
          justifyContent: "space-between",
          padding: 80,
          width: OG_IMAGE_WIDTH,
        }}
      >
        {isDefaultInstanceName(instanceName) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img alt="" height={90} src={assets.logoDataUri} width={245} />
        ) : (
          <div style={{ color: COLORS.accent, display: "flex", fontSize: 56, fontWeight: 700 }}>
            {instanceName}
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column" }}>
          {eyebrow ? (
            <div
              style={{
                color: COLORS.label,
                fontSize: 20,
                letterSpacing: 2,
                marginBottom: 16,
                textTransform: "uppercase",
              }}
            >
              {eyebrow}
            </div>
          ) : null}
          <div
            style={{
              WebkitBoxOrient: "vertical",
              WebkitLineClamp: 2,
              color: COLORS.headline,
              display: "-webkit-box",
              fontSize: 52,
              fontWeight: 700,
              lineHeight: 1.25,
              maxWidth: 1000,
              overflow: "hidden",
            }}
          >
            {headline}
          </div>
          {accent ? (
            <div style={{ color: COLORS.accent, fontSize: 32, fontWeight: 700, marginTop: 20 }}>
              {accent}
            </div>
          ) : null}
        </div>
      </div>
    ),
    {
      fonts: [
        { data: assets.fontRegular, name: "Geist", style: "normal", weight: 400 },
        { data: assets.fontBold, name: "Geist", style: "normal", weight: 700 },
      ],
      height: OG_IMAGE_HEIGHT,
      width: OG_IMAGE_WIDTH,
    },
  );
}

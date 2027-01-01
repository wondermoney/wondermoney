"use client";

import { FileText, Upload, X } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";
import Dropzone, {
  type DropzoneProps,
  ErrorCode,
  type FileRejection,
} from "react-dropzone";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { useControllableState } from "@/lib/utils/useControllableState";

export type FileRejectReason = "size_limit" | "unsupported_file";

// https://github.com/sadmann7/file-uploader/blob/main/src/app/_components/react-hook-form-demo.tsx
interface FileUploaderProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Value of the uploader.
   * @type File[]
   * @default undefined
   * @example value={files}
   */
  value?: File[];

  /**
   * Function to be called when the value changes.
   * @type (files: File[]) => void
   * @default undefined
   * @example onValueChange={(files) => setFiles(files)}
   */
  onValueChange?: (files: File[]) => void;

  /**
   * Called when a chosen file is refused before any upload, with why: over `maxSize`, or not one
   * of the `accept` types.
   */
  onReject?: (reason: FileRejectReason) => void;

  /**
   * Function to be called when files are uploaded.
   * @type (files: File[]) => Promise<void>
   * @default undefined
   * @example onUpload={(files) => uploadFiles(files)}
   */
  onUpload?: (files: File[]) => Promise<void>;

  /**
   * Progress of the uploaded files.
   * @type Record<string, number> | undefined
   * @default undefined
   * @example progresses={{ "file1.png": 50 }}
   */
  progresses?: Record<string, number>;

  /**
   * Accepted file types for the uploader.
   * @type { [key: string]: string[]}
   * @default
   * ```ts
   * { "image/*": [] }
   * ```
   * @example accept={["image/png", "image/jpeg"]}
   */
  accept?: DropzoneProps["accept"];

  /**
   * Maximum file size for the uploader.
   * @type number | undefined
   * @default 1024 * 1024 * 2 // 2MB
   * @example maxSize={1024 * 1024 * 2} // 2MB
   */
  maxSize?: DropzoneProps["maxSize"];

  /**
   * Maximum number of files for the uploader.
   * @type number | undefined
   * @default 1
   * @example maxFileCount={4}
   */
  maxFileCount?: DropzoneProps["maxFiles"];

  /**
   * Whether the uploader should accept multiple files.
   * @type boolean
   * @default false
   * @example multiple
   */
  multiple?: boolean;

  /**
   * Whether the uploader is disabled.
   * @type boolean
   * @default false
   * @example disabled
   */
  disabled?: boolean;
}

export function FileUploader(props: FileUploaderProps) {
  const t = useTranslations();
  const locale = useLocale();
  const {
    value: valueProp,
    onValueChange,
    onReject,
    onUpload,
    progresses,
    accept = {
      "image/*": [],
    },
    maxSize = 1024 * 1024 * 2,
    maxFileCount = 1,
    multiple = false,
    disabled = false,
    className,
    ...dropzoneProps
  } = props;

  const [files, setFiles] = useControllableState({
    prop: valueProp,
    onChange: onValueChange,
  });

  const formatFileSize = React.useCallback(
    (bytes: number) => {
      const units = [
        { threshold: 1, unit: "byte" as const },
        { threshold: 1024, unit: "kilobyte" as const },
        { threshold: 1024 ** 2, unit: "megabyte" as const },
        { threshold: 1024 ** 3, unit: "gigabyte" as const },
      ];

      const selectedUnit =
        [...units]
          .reverse()
          .find((candidate) => bytes >= candidate.threshold) ?? units[0];
      const value = bytes / selectedUnit.threshold;

      return new Intl.NumberFormat(locale, {
        maximumFractionDigits: selectedUnit.unit === "byte" ? 0 : 1,
        style: "unit",
        unit: selectedUnit.unit,
        unitDisplay: "narrow",
      }).format(value);
    },
    [locale],
  );

  const onDrop = React.useCallback(
    (acceptedFiles: File[], rejectedFiles: FileRejection[]) => {
      // Since react-dropzone 19, a drop over the file limit accepts the files up to the limit
      // and rejects the rest. Keep refusing the whole drop, so a too-big drop never starts an
      // upload of only some of its files.
      const exceedsLimit = rejectedFiles.some(({ errors }) =>
        errors.some((error) => error.code === ErrorCode.TooManyFiles),
      );

      if (exceedsLimit) {
        toast.error(t("file-uploader-too-many-files", { count: maxFileCount }));
        return;
      }

      if (!multiple && maxFileCount === 1 && acceptedFiles.length > 1) {
        toast.error(t("file-uploader-too-many-files", { count: maxFileCount }));
        return;
      }

      if ((files?.length ?? 0) + acceptedFiles.length > maxFileCount) {
        toast.error(t("file-uploader-too-many-files", { count: maxFileCount }));
        return;
      }

      const newFiles = acceptedFiles.map((file) =>
        Object.assign(file, {
          preview: URL.createObjectURL(file),
        }),
      );

      const updatedFiles = files ? [...files, ...newFiles] : newFiles;

      setFiles(updatedFiles);

      if (rejectedFiles.length > 0) {
        rejectedFiles.forEach(({ file }) => {
          toast.error(t("file-uploader-file-rejected", { name: file.name }));
        });
        const wrongType = rejectedFiles[0].errors.some(
          (error) => error.code === ErrorCode.FileInvalidType,
        );
        onReject?.(wrongType ? "unsupported_file" : "size_limit");
      }

      if (
        onUpload &&
        updatedFiles.length > 0 &&
        updatedFiles.length <= maxFileCount
      ) {
        toast.promise(onUpload(updatedFiles), {
          loading: t("file-uploader-uploading", { count: updatedFiles.length }),
          success: () => {
            setFiles([]);
            return t("file-uploader-uploaded", { count: updatedFiles.length });
          },
          error: t("file-uploader-upload-failed", {
            count: updatedFiles.length,
          }),
        });
      }
    },
    [files, maxFileCount, multiple, onReject, onUpload, setFiles, t],
  );

  function onRemove(index: number) {
    if (!files) return;
    const newFiles = files.filter((_, i) => i !== index);
    setFiles(newFiles);
    onValueChange?.(newFiles);
  }

  // Revoke preview url when component unmounts
  React.useEffect(() => {
    return () => {
      if (!files) return;
      files.forEach((file) => {
        if (isFileWithPreview(file)) {
          URL.revokeObjectURL(file.preview);
        }
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isDisabled = disabled || (files?.length ?? 0) >= maxFileCount;
  const dropzoneDescription =
    maxFileCount === Infinity
      ? t("file-uploader-dropzone-description-unlimited", {
          maxSize: formatFileSize(maxSize),
        })
      : t("file-uploader-dropzone-description", {
          count: maxFileCount,
          maxSize: formatFileSize(maxSize),
        });

  return (
    <div className="relative flex flex-col gap-6">
      <Dropzone
        onDrop={onDrop}
        accept={accept}
        maxSize={maxSize}
        maxFiles={maxFileCount}
        multiple={maxFileCount > 1 || multiple}
        disabled={isDisabled}
        // react-dropzone 19.2 added paste-to-upload; the uploader takes drops and the picker only.
        noPaste
      >
        {({ getRootProps, getInputProps, isDragActive }) => (
          <div
            // First: `FormControl` passes a ref, and without its own the dropzone ignores the keyboard.
            {...dropzoneProps}
            {...getRootProps({ role: "button" })}
            className={cn(
              "group border-input hover:bg-muted relative grid min-h-46 w-full cursor-pointer place-items-center rounded-lg border border-dashed p-4 text-center transition-colors",
              "ring-offset-background focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
              isDragActive && "border-primary bg-primary/10",
              isDisabled && "pointer-events-none opacity-60",
              className,
            )}
          >
            {/* Hidden: its built-in English name would become part of the button's. */}
            <input {...getInputProps({ "aria-hidden": true })} />
            {isDragActive ? (
              <div className="flex flex-col items-center justify-center gap-3">
                <div className="bg-muted rounded-full p-3">
                  <Upload
                    className="text-muted-foreground size-7"
                    aria-hidden="true"
                  />
                </div>
                <p className="text-muted-foreground font-medium">
                  {t("file-uploader-dropzone-active-title")}
                </p>
                <p className="text-muted-foreground text-sm">
                  {t("file-uploader-dropzone-active-description")}
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-3">
                <div className="bg-muted rounded-full p-3">
                  <Upload className="size-7" aria-hidden="true" />
                </div>
                <div className="flex flex-col gap-1">
                  <p className="font-medium">
                    <span className="sm:hidden">
                      {t("file-uploader-choose-file")}
                    </span>
                    <span className="hidden sm:inline">
                      {t("file-uploader-dropzone-title")}
                    </span>
                  </p>
                  <p className="text-muted-foreground text-sm">
                    {dropzoneDescription}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </Dropzone>
      {files?.length ? (
        <ScrollArea className="h-fit w-full px-3">
          <div className="flex max-h-48 flex-col gap-4">
            {files?.map((file, index) => (
              <FileCard
                key={index}
                file={file}
                formatFileSize={formatFileSize}
                onRemove={() => onRemove(index)}
                progress={progresses?.[file.name]}
              />
            ))}
          </div>
        </ScrollArea>
      ) : null}
    </div>
  );
}

interface FileCardProps {
  file: File;
  formatFileSize: (bytes: number) => string;
  onRemove: () => void;
  progress?: number;
}

function FileCard({ file, formatFileSize, progress, onRemove }: FileCardProps) {
  const t = useTranslations();

  return (
    <div className="relative flex items-center gap-3">
      <div className="flex flex-1 gap-3">
        {isFileWithPreview(file) ? <FilePreview file={file} /> : null}
        <div className="flex w-full flex-col gap-2">
          <div className="flex flex-col gap-1">
            <p className="text-foreground line-clamp-1 text-sm font-medium">
              {file.name}
            </p>
            <p className="text-muted-foreground text-xs">
              {formatFileSize(file.size)}
            </p>
          </div>
          {progress ? <Progress value={progress} /> : null}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="icon"
          className="size-7"
          onClick={onRemove}
        >
          <X className="size-4" aria-hidden="true" />
          <span className="sr-only">{t("file-uploader-remove-file")}</span>
        </Button>
      </div>
    </div>
  );
}

function isFileWithPreview(file: File): file is File & { preview: string } {
  return "preview" in file && typeof file.preview === "string";
}

interface FilePreviewProps {
  file: File & { preview: string };
}

function FilePreview({ file }: FilePreviewProps) {
  if (file.type.startsWith("image/")) {
    return (
      <Image
        src={file.preview}
        alt={file.name}
        width={48}
        height={48}
        loading="lazy"
        className="aspect-square shrink-0 rounded-md object-cover"
      />
    );
  }

  return <FileText className="size-10" strokeWidth={1} aria-hidden="true" />;
}

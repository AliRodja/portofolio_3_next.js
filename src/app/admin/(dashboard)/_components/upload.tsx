"use client";

import { upload } from "@vercel/blob/client";
import { createContext, useContext, type ReactNode } from "react";
import { UPLOAD_MAX_SIZE, UPLOAD_TYPES, type UploadMode } from "@/lib/uploads";

const UploadModeContext = createContext<UploadMode>("disabled");

const CONVERTIBLE_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);
const WEBP_QUALITY = 0.82;
const MAX_IMAGE_DIMENSION = 2400;

export function UploadModeProvider({
  mode,
  children,
}: {
  mode: UploadMode;
  children: ReactNode;
}) {
  return <UploadModeContext value={mode}>{children}</UploadModeContext>;
}

export function useUploadMode() {
  return useContext(UploadModeContext);
}

// Skip PDFs and GIFs so documents and animated images stay intact.
async function convertToWebp(file: File): Promise<File> {
  if (!CONVERTIBLE_IMAGE_TYPES.has(file.type)) {
    return file;
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }

  try {
    const scale = Math.min(
      1,
      MAX_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height),
    );
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", WEBP_QUALITY),
    );
    if (!blob || blob.type !== "image/webp") return file;

    if (file.type === "image/webp" && scale === 1 && blob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, "") || "image";
    return new File([blob], `${baseName}.webp`, {
      type: "image/webp",
      lastModified: file.lastModified,
    });
  } finally {
    bitmap.close();
  }
}

export async function uploadFile(
  mode: UploadMode,
  file: File,
  folder: string,
): Promise<string> {
  if (!UPLOAD_TYPES.includes(file.type)) {
    throw new Error(`"${file.name}" is not a JPG, PNG, WebP, AVIF, GIF, or PDF.`);
  }

  const preparedFile = await convertToWebp(file);
  if (preparedFile.size > UPLOAD_MAX_SIZE) {
    throw new Error(`"${file.name}" is larger than 10 MB.`);
  }

  if (mode === "blob") {
    try {
      const blob = await upload(`${folder}/${preparedFile.name}`, preparedFile, {
        access: "public",
        handleUploadUrl: "/api/admin/upload",
      });
      return blob.url;
    } catch (error) {
      console.error(error);
      throw new Error("Upload to Vercel Blob failed. Check BLOB_READ_WRITE_TOKEN.");
    }
  }

  if (mode === "local") {
    const body = new FormData();
    body.append("file", preparedFile);
    body.append("folder", folder);
    const response = await fetch("/api/admin/upload/local", { method: "POST", body });
    const result = (await response.json().catch(() => ({}))) as {
      url?: string;
      error?: string;
    };
    if (!response.ok || !result.url) {
      throw new Error(result.error ?? "Upload failed.");
    }
    return result.url;
  }

  throw new Error(
    "Uploads are not set up. Add BLOB_READ_WRITE_TOKEN, or use a link instead.",
  );
}

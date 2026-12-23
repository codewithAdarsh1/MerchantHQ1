export interface UploadedImageAsset {
    id: string;
    name: string;
    data: string;
    mimeType: string;
    previewUrl: string;
}

const MAX_DIMENSION = 1280;
const MAX_RAW_BYTES = 10 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === "string") {
                resolve(reader.result);
            } else {
                reject(new Error("Could not read image file."));
            }
        };
        reader.onerror = () => reject(new Error("Failed to read image file."));
        reader.readAsDataURL(file);
    });
}

function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Invalid image file."));
        img.src = src;
    });
}

export async function readImageFileForUpload(
    file: File
): Promise<UploadedImageAsset> {
    if (!file.type.startsWith("image/")) {
        throw new Error("Please upload a PNG, JPG, or WebP image.");
    }
    if (file.size > MAX_RAW_BYTES) {
        throw new Error("Image must be 10 MB or smaller.");
    }

    const rawDataUrl = await readFileAsDataUrl(file);
    const img = await loadImage(rawDataUrl);

    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    const needsResize =
        width > MAX_DIMENSION ||
        height > MAX_DIMENSION ||
        file.size > 900 * 1024 ||
        file.type === "image/webp" ||
        file.type === "image/png";

    let finalDataUrl = rawDataUrl;
    let outputMime = file.type || "image/jpeg";

    if (needsResize && width > 0 && height > 0) {
        const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (ctx) {
            ctx.drawImage(img, 0, 0, width, height);
            outputMime = file.type === "image/png" ? "image/png" : "image/jpeg";
            finalDataUrl = canvas.toDataURL(
                outputMime,
                outputMime === "image/jpeg" ? 0.86 : undefined
            );
        }
    }

    const commaIndex = finalDataUrl.indexOf(",");
    const base64Data =
        commaIndex >= 0 ? finalDataUrl.slice(commaIndex + 1) : finalDataUrl;

    return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name || "product-image.jpg",
        data: base64Data,
        mimeType: outputMime,
        previewUrl: finalDataUrl,
    };
}

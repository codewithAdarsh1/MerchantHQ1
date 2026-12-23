// Server-side Cloudflare Workers AI image helper.
// Uses CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN from process.env only.
// Never log or expose the API token.

const DEFAULT_CF_IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const DEFAULT_CF_IMG2IMG_MODEL = "@cf/runwayml/stable-diffusion-v1-5-img2img";

function isRealEnvValue(val?: string): string | null {
  const cleaned = (val || "").trim();
  if (!cleaned) return null;
  if (/^(MY_|YOUR_|CHANGE_ME|PLACEHOLDER|REPLACE_)/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function getCloudflareWorkersAiConfig(): {
  accountId: string;
  apiToken: string;
  imageModel: string;
  img2imgModel: string;
} | null {
  const accountId = isRealEnvValue(process.env.CLOUDFLARE_ACCOUNT_ID);
  const apiToken = isRealEnvValue(process.env.CLOUDFLARE_API_TOKEN);
  if (!accountId || !apiToken) return null;
  return {
    accountId,
    apiToken,
    imageModel:
      isRealEnvValue(process.env.CLOUDFLARE_IMAGE_MODEL) ||
      DEFAULT_CF_IMAGE_MODEL,
    img2imgModel:
      isRealEnvValue(process.env.CLOUDFLARE_IMG2IMG_MODEL) ||
      DEFAULT_CF_IMG2IMG_MODEL,
  };
}

export function isCloudflareWorkersAiConfigured(): boolean {
  return getCloudflareWorkersAiConfig() !== null;
}

export function buildProductEnhancementPrompt(
  productName: string,
  visualNotes?: string,
  style: "catalog" | "marketing" = "catalog"
): string {
  const cleanName = productName.trim() || "retail product";
  const detail = visualNotes?.trim()
    ? ` Preserve the exact product look, color, and packaging: ${visualNotes.trim()}.`
    : "";

  if (style === "marketing") {
    return [
      `Editorial commercial studio product photograph of ${cleanName}.${detail}`,
      "Placed as the hero centerpiece on a clean pastel glossy surface matching the product color palette,",
      "soft diffused natural daylight backdrop, tasteful minimal natural props relevant to the product,",
      "gentle realistic reflection and contact shadow, crisp shallow depth of field, magazine-quality advertising shot,",
      "full-bleed pure photograph ONLY — no text, no price tags, no badges, no buttons, no borders, no frames, no watermark.",
    ].join(" ");
  }

  return [
    `Clean commercial e-commerce studio product photography of ${cleanName}.${detail}`,
    "Centered hero composition on a warm minimalist cream tabletop with soft natural daylight,",
    "crisp focus, subtle realistic shadow, spotless background, appetizing colors,",
    "shot on a professional camera, no clutter, no text, no borders, no watermark.",
  ].join(" ");
}

function parseDataUrlToBytes(
  base64OrDataUrl: string
): { bytes: number[]; rawBase64: string; mimeType: string } | null {
  const trimmed = base64OrDataUrl.trim();
  const dataUrlMatch = /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/.exec(trimmed);
  const mimeType = dataUrlMatch ? dataUrlMatch[1] : "image/jpeg";
  const rawBase64 = (dataUrlMatch ? dataUrlMatch[2] : trimmed).replace(/\s+/g, "");
  if (!rawBase64 || rawBase64.length < 32) return null;
  try {
    const buf = Buffer.from(rawBase64, "base64");
    if (buf.length === 0) return null;
    return { bytes: Array.from(buf), rawBase64, mimeType };
  } catch {
    return null;
  }
}

async function parseCloudflareImageResponse(
  res: Response
): Promise<{ dataUrl: string; mimeType: string }> {
  const contentType = (res.headers.get("content-type") || "").toLowerCase();

  if (contentType.includes("application/json")) {
    const json = (await res.json()) as {
      success?: boolean;
      errors?: Array<{ message?: string }>;
      result?: { image?: string };
    };
    if (json.success === false) {
      const msg = json.errors?.[0]?.message || "Cloudflare Workers AI returned an error";
      throw new Error(msg);
    }
    const b64 = json.result?.image;
    if (!b64 || typeof b64 !== "string") {
      throw new Error("Cloudflare Workers AI response did not include an image");
    }
    const mimeType = b64.startsWith("/9j/") ? "image/jpeg" : "image/png";
    return {
      dataUrl: `data:${mimeType};base64,${b64}`,
      mimeType,
    };
  }

  const arrayBuf = await res.arrayBuffer();
  const buf = Buffer.from(arrayBuf);
  if (buf.length < 64) {
    throw new Error("Cloudflare Workers AI returned an empty image");
  }
  const mimeType = contentType.startsWith("image/")
    ? contentType.split(";")[0]
    : "image/png";
  return {
    dataUrl: `data:${mimeType};base64,${buf.toString("base64")}`,
    mimeType,
  };
}

export async function generateMarketingImageWithCloudflare(params: {
  prompt: string;
  steps?: number;
  width?: number;
  height?: number;
}): Promise<{ dataUrl: string; model: string; mimeType: string }> {
  const cfg = getCloudflareWorkersAiConfig();
  if (!cfg) {
    throw new Error(
      "Cloudflare Workers AI is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to your .env file."
    );
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
    cfg.accountId
  )}/ai/run/${cfg.imageModel}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35_000);
  try {
    const isFlux = cfg.imageModel.includes("flux");
    const body = isFlux
      ? {
          prompt: params.prompt.slice(0, 1200),
          steps: Math.min(8, Math.max(2, params.steps ?? 4)),
        }
      : {
          prompt: params.prompt.slice(0, 1200),
          ...(params.width ? { width: params.width } : {}),
          ...(params.height ? { height: params.height } : {}),
        };

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(
        `Cloudflare Workers AI failed (${res.status}): ${errText.slice(0, 180) || "Request rejected"}`
      );
    }

    const parsed = await parseCloudflareImageResponse(res);
    return {
      ...parsed,
      model: cfg.imageModel,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Enhances a raw phone/camera photo of a product into a clean, bright,
 * studio-style photo suitable for WhatsApp customer replies & catalogs.
 * Prefers img2img so the actual product silhouette & packaging stay recognizable,
 * and falls back cleanly to Flux text-to-image if img2img isn't available.
 */
export async function enhanceProductPhotoWithCloudflare(params: {
  productName: string;
  imageBase64?: string;
  visualNotes?: string;
  style?: "catalog" | "marketing";
}): Promise<{
  dataUrl: string;
  model: string;
  mode: "img2img" | "flux";
  mimeType: string;
}> {
  const cfg = getCloudflareWorkersAiConfig();
  if (!cfg) {
    throw new Error(
      "Cloudflare Workers AI is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to your .env file."
    );
  }

  const style = params.style || "catalog";
  const prompt = buildProductEnhancementPrompt(
    params.productName,
    params.visualNotes,
    style
  );

  // Try image-to-image first when a raw photo is provided
  if (params.imageBase64) {
    const parsedBytes = parseDataUrlToBytes(params.imageBase64);
    if (parsedBytes) {
      const img2imgUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
        cfg.accountId
      )}/ai/run/${cfg.img2imgModel}`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 35_000);
      try {
        const res = await fetch(img2imgUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cfg.apiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            prompt,
            negative_prompt:
              "text, words, letters, price tag, logo overlay, badge, button, border, white frame, collage, flyer, blurry, dark, messy background, cluttered yard, buildings, cars, low quality, distorted, watermark",
            image: parsedBytes.bytes,
            strength: style === "marketing" ? 0.58 : 0.42,
            guidance: 7.5,
            num_steps: 20,
          }),
          signal: controller.signal,
        });
        if (res.ok) {
          const parsed = await parseCloudflareImageResponse(res);
          return {
            ...parsed,
            model: cfg.img2imgModel,
            mode: "img2img",
          };
        }
      } catch {
        // Fall through to Flux text-to-image cleanly
      } finally {
        clearTimeout(timer);
      }
    }
  }

  const generated = await generateMarketingImageWithCloudflare({ prompt });
  return {
    ...generated,
    mode: "flux",
  };
}

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Generates an image using Cloudflare Workers AI (Stable Diffusion XL Base)
 * and caches it locally inside the Express public folder.
 * Falls back to Pollinations.ai if credentials are missing or API fails.
 * 
 * @param {string} prompt - Text prompt for image generation
 * @param {string} nodeId - Story node ID used to name the cached file
 * @returns {Promise<string|null>} Relative URL of the generated image or null if failed
 */
export async function generateCloudflareImage(prompt, nodeId) {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;

  if (!accountId || !apiToken) {
    console.warn("⚠️ [Cloudflare AI] Cloudflare credentials missing. Falling back to Pollinations.ai");
    return generateFallbackImage(prompt, nodeId);
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/stabilityai/stable-diffusion-xl-base-1.0`;

  try {
    console.log(`🎨 [Cloudflare AI] Requesting image for node: ${nodeId} | prompt: "${prompt.slice(0, 60)}..."`);
    
    // Add timeout to prevent hanging
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000); // 20s timeout

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          prompt: prompt,
          negative_prompt: "blurry, out of focus, fog, foggy, dark, shadow, black background, low quality, distorted, ugly, watermark, text, signature, worst quality, low resolution, bad hands, deformed",
          width: 1024,
          height: 1024
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Cloudflare AI API returned HTTP ${response.status}: ${errText}`);
      }

      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      const base64Image = buffer.toString('base64');
      console.log(`🎨 [Cloudflare AI] Image generated successfully for node: ${nodeId}`);
      return `data:image/png;base64,${base64Image}`;
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (err) {
    console.error("❌ [Cloudflare AI Error] Image generation failed. Triggering fallback:", err.message);
    return generateFallbackImage(prompt, nodeId);
  }
}

/**
 * Fallback image generator using Pollinations.ai
 */
async function generateFallbackImage(prompt, nodeId) {
  try {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) return null;

    const encodedPrompt = encodeURIComponent(cleanPrompt);
    const imageUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true&negative=blurry,out%20of%20focus,fog,foggy,dark,lowquality,distorted,ugly,watermark,text`;
    console.log(`🎨 [Image Fallback] Fetching image from: ${imageUrl}`);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000); // 15s timeout

    try {
      const response = await fetch(imageUrl, { signal: controller.signal });

      if (!response.ok) {
        throw new Error(`Pollinations AI returned HTTP ${response.status}`);
      }

      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      const base64Image = buffer.toString('base64');
      console.log(`🎨 [Image Fallback] Image generated successfully for node: ${nodeId}`);
      return `data:image/png;base64,${base64Image}`;
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (err) {
    console.error("❌ [Image Fallback Error] Fallback image generation failed:", err.message);
    return null;
  }
}

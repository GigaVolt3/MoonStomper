import { AUDIO_MODEL, AUDIO_FALLBACK, VISION_MODEL, fetchWithTimeout, callGroqAPIWithChain, GROQ_BASE_URL } from './modelRouter.js';
import { getImageDescription, saveImageDescription } from '../database/memoryDb.js';

const MAX_AUDIO_SIZE = 25 * 1024 * 1024; // 25MB max audio
const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10MB max image

async function runWhisperTranscription(audioUrl, contentType, model, apiKey) {
  console.log(`🎙️ [Audio] Fetching audio from: ${audioUrl}`);
  const res = await fetchWithTimeout(audioUrl);
  if (!res.ok) throw new Error(`Failed to download audio file: HTTP ${res.status}`);

  // Check content-length header before downloading
  const contentLength = parseInt(res.headers.get('content-length') || '0', 10);
  if (contentLength > MAX_AUDIO_SIZE) {
    throw new Error(`Audio file too large: ${(contentLength / 1024 / 1024).toFixed(1)}MB exceeds ${MAX_AUDIO_SIZE / 1024 / 1024}MB limit`);
  }

  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_AUDIO_SIZE) {
    throw new Error(`Downloaded audio size ${(arrayBuffer.byteLength / 1024 / 1024).toFixed(1)}MB exceeds limit`);
  }
  const fileBlob    = new Blob([arrayBuffer], { type: contentType });
  const formData    = new FormData();
  formData.append('model', model);
  const ext = contentType.includes('mp3') ? 'mp3' : contentType.includes('wav') ? 'wav' : contentType.includes('m4a') ? 'm4a' : 'ogg';
  formData.append('file', fileBlob, `audio.${ext}`);

  console.log(`🎙️ [Audio] Requesting transcription using ${model}...`);
  const groqRes = await fetchWithTimeout(`${GROQ_BASE_URL}/audio/transcriptions`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${apiKey}` },
    body: formData
  });

  if (!groqRes.ok) {
    const errText = await groqRes.text();
    throw new Error(`Groq Audio API returned HTTP ${groqRes.status}: ${errText}`);
  }

  return (await groqRes.json()).text || '';
}

/**
 * Transcribes an audio file from a Discord attachment URL.
 * Tries GROQ_AUDIO_MODEL (turbo/fast) first, falls back to GROQ_AUDIO_FALLBACK (accurate).
 * Returns null (not throws) if all STT models are blocked, so callers can show in-character message.
 */
export async function transcribeAudio(audioUrl, contentType = 'audio/ogg') {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey || apiKey === 'YOUR_GROQ_API_KEY_HERE') {
    throw new Error('Groq API Key is not configured in environment variables.');
  }

  const sttChain = [...new Set([AUDIO_MODEL, AUDIO_FALLBACK])].filter(Boolean);

  for (const model of sttChain) {
    try {
      const text = await runWhisperTranscription(audioUrl, contentType, model, apiKey);
      if (model !== sttChain[0]) console.log(`✅ [Audio] Transcribed with fallback model "${model}"`);
      return text;
    } catch (err) {
      const isBlocked   = err.message.includes('403') || err.message.toLowerCase().includes('blocked') || err.message.toLowerCase().includes('permission');
      const isRateLimit = err.message.includes('429') || err.message.toLowerCase().includes('rate limit');

      if (isBlocked) {
        console.warn(`🚫 [Audio] STT model "${model}" is blocked. Trying next in chain...`);
      } else if (isRateLimit) {
        console.warn(`⚠️ [Audio] STT model "${model}" rate limited. Trying next in chain...`);
      } else {
        console.error(`❌ [Audio] STT model "${model}" failed: ${err.message}. Trying next...`);
      }
    }
  }

  console.warn('⚠️ [Audio] All STT models in chain exhausted. Returning null.');
  return null;
}

/**
 * Sends an image to the vision model to get a detailed context and description.
 */
export async function analyzeImage(base64ImageUrl) {
  const systemPrompt = "You are a precise Wuxia and RPG gaming visual analysis AI. Describe this image in detail. Be specific about any text, stats, character stats, level, UI elements, equipped weapons, items, action options, game menus, or scenery visible, so that a text-only chatbot can understand the context of the image.";
  const messages = [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: [
        { type: 'text', text: "Please describe this image in detail." },
        { type: 'image_url', image_url: { url: base64ImageUrl } }
      ]
    }
  ];

  const visionChain = [VISION_MODEL, 'llama-3.2-11b-vision-preview'].filter((m, i, a) => m && a.indexOf(m) === i);

  console.log(`📡 [Vision] Analyzing image using model chain: ${visionChain.join(' → ')}`);
  
  const result = await callGroqAPIWithChain(messages, visionChain, 1500, 'general');
  return result.content;
}

/**
 * Checks cache for image description; downloads and analyzes the image if not cached.
 */
export async function getOrAnalyzeImage(attachment) {
  if (!attachment || !attachment.id) return null;

  const cachedDesc = getImageDescription(attachment.id);
  if (cachedDesc) {
    console.log(`💾 [Image Cache Hit] Found description for image ${attachment.id}`);
    return cachedDesc;
  }

  try {
    console.log(`📸 [Vision] Downloading image: ${attachment.name} (${attachment.contentType})`);
    const imgResp = await fetchWithTimeout(attachment.url);
    if (!imgResp.ok) {
      throw new Error(`Failed to download image: ${imgResp.status} ${imgResp.statusText}`);
    }
    // Check content-length header before downloading
    const contentLength = parseInt(imgResp.headers.get('content-length') || '0', 10);
    if (contentLength > MAX_IMAGE_SIZE) {
      throw new Error(`Image file too large: ${(contentLength / 1024 / 1024).toFixed(1)}MB exceeds ${MAX_IMAGE_SIZE / 1024 / 1024}MB limit`);
    }
    const arrayBuffer = await imgResp.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_IMAGE_SIZE) {
      throw new Error(`Downloaded image size ${(arrayBuffer.byteLength / 1024 / 1024).toFixed(1)}MB exceeds limit`);
    }
    const base64Str = Buffer.from(arrayBuffer).toString('base64');
    const base64ImageUrl = `data:${attachment.contentType || 'image/png'};base64,${base64Str}`;

    const description = await analyzeImage(base64ImageUrl);
    if (description && description.trim()) {
      const cleanDesc = description.trim();
      saveImageDescription(attachment.id, cleanDesc);
      console.log(`✅ [Vision] Successfully analyzed and cached image ${attachment.id}`);
      return cleanDesc;
    }
  } catch (err) {
    console.error(`❌ [Vision Error] Failed to get or analyze image ${attachment.id}:`, err.message);
  }
  return null;
}

/**
 * Fetches an image from Pollinations.ai for the given prompt and returns it as a Buffer.
 * Returns null if the generation fails.
 */
export async function generateImageBuffer(prompt) {
  try {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) return null;

    const encodedPrompt = encodeURIComponent(cleanPrompt);
    const imageUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}`;
    
    console.log(`🎨 [Image Gen] Fetching image from: ${imageUrl}`);
    const response = await fetchWithTimeout(imageUrl);
    if (!response.ok) {
      throw new Error(`Pollinations AI returned HTTP ${response.status}`);
    }
    
    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  } catch (err) {
    console.error(`❌ [Image Gen Error] Failed to generate image:`, err.message);
    return null;
  }
}

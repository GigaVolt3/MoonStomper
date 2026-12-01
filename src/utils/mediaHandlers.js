import { AUDIO_MODEL, AUDIO_FALLBACK, VISION_MODEL, fetchWithTimeout, callGroqAPIWithChain, GROQ_BASE_URL, readJsonWithDeadline } from './modelRouter.js';
import { getImageDescription, saveImageDescription, incrementDailyModelUsage } from '../database/memoryDb.js';



const MAX_AUDIO_SIZE = 25 * 1024 * 1024;
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

async function runWhisperTranscription(audioUrl, contentType, model, apiKey) {
  console.log(`🎙️ [Audio] Fetching audio from: ${audioUrl}`);
  const res = await fetchWithTimeout(audioUrl);
  if (!res.ok) throw new Error(`Failed to download audio file: HTTP ${res.status}`);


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

  const transcript = (await readJsonWithDeadline(groqRes)).text || '';
  try { incrementDailyModelUsage(model); } catch (usageErr) { console.error(`⚠️ [Daily Model Usage Error] Failed to log usage for ${model}:`, usageErr.message); }
  return transcript;
}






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




export async function analyzeImage(base64ImageUrl) {
  if (!base64ImageUrl) return null;




  let gate = null;
  try {
    const { canAfford, beginExclusive } = await import('./memoryPressure.js');
    gate = { canAfford, beginExclusive };
    const decision = canAfford('large', { name: 'ocr.analyzeImage' });
    if (!decision.ok) {
      console.warn(`[Vision/OCR] Deferred: memory ${decision.state} (${decision.reason}), RSS ${decision.rssMb}MB`);
      return 'Image analysis is temporarily deferred — the server is under memory pressure. Please try again shortly.';
    }
    beginExclusive('ocr.analyzeImage');
  } catch {
    gate = null;
  }
  try {
    return await analyzeImageInner(base64ImageUrl);
  } finally {
    if (gate) {
      try {
        const { endExclusive } = await import('./memoryPressure.js');
        endExclusive('ocr.analyzeImage');
      } catch {}
    }
  }
}

async function analyzeImageInner(base64ImageUrl) {
  try {

    const { extractTextFromImage } = await import('./ocrService.js');
    const extractedText = await extractTextFromImage(base64ImageUrl);
    if (!extractedText || extractedText.length < 5) {
      console.log('🔍 [Vision/OCR] No substantial text detected in image.');
      return 'An image was attached, but no readable in-game text or stat numbers could be detected.';
    }

    console.log(`🔍 [Vision/OCR] Successfully extracted ${extractedText.length} chars. Synthesizing with Groq...`);


    const messages = [
      {
        role: 'system',
        content: 'You are a precise Wuxia and RPG gaming visual analysis AI for Where Winds Meet (燕云十六声). A player provided OCR text extracted from a game screenshot or guide chart. Reconstruct the visible tables, gear slots (Weapon 1, Weapon 2, Disc, Pendant, Helmet, Chest, Greaves, Bracer, Ring), affixes, and stat values. Provide a structured summary of what the image shows.'
      },
      {
        role: 'user',
        content: `Here is the raw OCR text extracted from the player's screenshot/guide image:\n\n"""\n${extractedText}\n"""\n\nPlease structure this data clearly and highlight key stats and gear affixes.`
      }
    ];

    const result = await callGroqAPIWithChain(messages, ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'], 800, 'general');
    return result.content || extractedText;
  } catch (err) {
    console.error('❌ [Vision/OCR] Image processing error:', err.message);
    return null;
  }
}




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

import { createWorker } from 'tesseract.js';
import sharp from 'sharp';
import { tuneSharp } from './nativeMemory.js';
tuneSharp(sharp);








let ocrChain = Promise.resolve();
export async function extractTextFromImage(base64ImageUrl) {
  if (!base64ImageUrl) return '';

  const run = ocrChain.then(() => extractTextFromImageInner(base64ImageUrl));
  ocrChain = run.catch(() => '').finally(() => {});
  return run;
}

async function extractTextFromImageInner(base64ImageUrl) {
  let worker = null;
  try {
    const base64Data = base64ImageUrl.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');


    const invertedBuffer = await sharp(buffer)
      .resize({ width: 1600, withoutEnlargement: false })
      .grayscale()
      .negate({ alpha: false })
      .normalize()
      .linear(1.3, -10)
      .sharpen()
      .toBuffer();

    console.log('🔍 [OCR] Running Inverted Contrast Tesseract Pass...');
    worker = await createWorker('eng');


    await worker.setParameters({
      tessedit_pageseg_mode: '6'
    });

    let ret = await worker.recognize(invertedBuffer);
    let extractedText = (ret.data?.text || '').trim();


    if (extractedText.length < 40) {
      console.log(`🔍 [OCR] Pass 1 yielded only ${extractedText.length} chars. Attempting Pass 2 (Standard Grayscale)...`);
      const standardBuffer = await sharp(buffer)
        .resize({ width: 1600, withoutEnlargement: false })
        .grayscale()
        .normalize()
        .sharpen()
        .toBuffer();

      await worker.setParameters({
        tessedit_pageseg_mode: '3'
      });

      const ret2 = await worker.recognize(standardBuffer);
      const text2 = (ret2.data?.text || '').trim();
      if (text2.length > extractedText.length) {
        extractedText = text2;
      }
    }




    if (extractedText.length < 30) {
      console.log(`🔍 [OCR] Local passes yielded ${extractedText.length} chars. Attempting Cloud OCR.space fallback...`);
      try {
        const formData = new URLSearchParams();
        formData.append('base64Image', `data:image/png;base64,${base64Data}`);
        formData.append('language', 'eng');
        formData.append('isTable', 'true');
        formData.append('OCREngine', '2');

        const cloudRes = await fetch('https://api.ocr.space/parse/image', {
          method: 'POST',
          headers: {
            'apikey': 'helloworld',
            'Content-Type': 'application/x-www-form-urlencoded'
          },
          body: formData.toString(),
          signal: AbortSignal.timeout(6000)
        });

        if (cloudRes.ok) {
          const cloudData = await cloudRes.json();
          const parsedResults = cloudData?.ParsedResults?.[0]?.ParsedText || '';
          if (parsedResults.trim().length > extractedText.length) {
            console.log(`✅ [OCR] Cloud OCR.space succeeded (${parsedResults.trim().length} chars).`);
            extractedText = parsedResults.trim();
          }
        }
      } catch (cloudErr) {
        console.warn('⚠️ [OCR] Cloud OCR fallback skipped:', cloudErr.message);
      }
    }

    console.log(`✅ [OCR] Extraction finished. Total text extracted: ${extractedText.length} chars.`);
    return extractedText;
  } catch (err) {
    console.error('❌ [OCR] Fatal OCR processing error:', err.message);
    return '';
  } finally {


    try { await worker?.terminate(); } catch {}
  }
}

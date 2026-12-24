/**
 * Utility to process and square-crop uploaded avatar images at high resolution
 * ensuring crystal clarity on retina screens while keeping storage efficient.
 */
export async function resizeImageToDataUrl(
  file: File,
  targetSize: number = 512,
  quality: number = 0.94
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      return reject(new Error('Selected file must be an image (PNG, JPG, WebP, etc.).'));
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Failed to parse image data.'));
      img.onload = () => {
        const naturalW = img.naturalWidth || img.width;
        const naturalH = img.naturalHeight || img.height;

        // Calculate centered square crop
        const minSide = Math.min(naturalW, naturalH);
        const sourceX = Math.round((naturalW - minSide) / 2);
        const sourceY = Math.round((naturalH - minSide) / 2);

        // High resolution size (up to 512px) for sharp display on any screen
        const finalSize = Math.min(targetSize, Math.max(minSide, 320));

        const canvas = document.createElement('canvas');
        canvas.width = finalSize;
        canvas.height = finalSize;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          return reject(new Error('Canvas context unavailable.'));
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        // Draw centered square crop
        ctx.drawImage(
          img,
          sourceX,
          sourceY,
          minSide,
          minSide,
          0,
          0,
          finalSize,
          finalSize
        );

        // Export high-quality image
        const isPng = file.type === 'image/png';
        const mimeType = isPng ? 'image/png' : 'image/jpeg';
        const dataUrl = canvas.toDataURL(mimeType, quality);
        resolve(dataUrl);
      };

      img.src = reader.result as string;
    };

    reader.readAsDataURL(file);
  });
}

export function emailImageCrop(width: number, height: number, ratio: number, zoom: number, x: number, y: number): {
  left: number; top: number; width: number; height: number;
} {
  const scale = Math.max(ratio / width, 1 / height) * zoom;
  const cropWidth = ratio / scale;
  const cropHeight = 1 / scale;
  return {
    left: (width - cropWidth) * x / 100,
    top: (height - cropHeight) * y / 100,
    width: cropWidth,
    height: cropHeight,
  };
}

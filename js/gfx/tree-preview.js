// Keep the authored branches and transparent canopy edges legible in the
// removal preview. The tinted atlas is shared by trees using the same art.
const tintedTrees = new WeakMap();
export function redTreeArt(image) {
  if (!image) return image;
  let tinted = tintedTrees.get(image);
  if (!tinted) {
    tinted = document.createElement('canvas');
    tinted.width = image.naturalWidth || image.width;
    tinted.height = image.naturalHeight || image.height;
    const g = tinted.getContext('2d');
    g.drawImage(image, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(252,46,40,0.78)';
    g.fillRect(0, 0, tinted.width, tinted.height);
    tintedTrees.set(image, tinted);
  }
  return tinted;
}

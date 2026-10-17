import {
  CubeTexture, CubeUVReflectionMapping, DataTexture, HalfFloatType,
  LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, RGBAFormat,
} from 'three';
import environmentUrl from '../../assets/materials/environment-pmrem.bin.gz?url';
import cubeUrl from '../../assets/materials/environment-cube.bin.gz?url&no-inline';
import reliefUrl from '../../assets/materials/rough-glass-relief.bin.gz?url';

const readPixels = async (url: string, signal: AbortSignal) => {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Material data request failed: ${response.status}`);
  let buffer = await response.arrayBuffer();
  const magic = new Uint8Array(buffer, 0, 2);
  // Some hosts decompress .gz responses through Content-Encoding themselves.
  if (magic[0] === 0x1f && magic[1] === 0x8b) {
    buffer = await new Response(new Blob([buffer]).stream()
      .pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  signal.throwIfAborted();
  const header = new DataView(buffer);
  const width = header.getUint32(0, true);
  const height = header.getUint32(4, true);
  const faces = header.getUint32(8, true);
  if (!width || !height || ![1, 6].includes(faces)
    || buffer.byteLength !== 12 + width * height * faces * 8) {
    throw new Error('Invalid baked material data');
  }
  return { width, height, faces, pixels: new Uint16Array(buffer, 12) };
};

const makeTexture = () => {
  const texture = new DataTexture(new Uint16Array(4), 1, 1, RGBAFormat, HalfFloatType);
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  return texture;
};

export const loadMaterialLighting = (signal: AbortSignal) => {
  const environment = makeTexture();
  environment.mapping = CubeUVReflectionMapping;
  environment.colorSpace = LinearSRGBColorSpace;
  const cube = new CubeTexture();
  cube.type = HalfFloatType;
  cube.colorSpace = LinearSRGBColorSpace;
  cube.minFilter = LinearMipmapLinearFilter;
  cube.magFilter = LinearFilter;
  cube.generateMipmaps = true;
  const ready = Promise.all([
    readPixels(environmentUrl, signal).then(({ width, height, pixels }) => {
      environment.image = { data: pixels, width, height };
      environment.needsUpdate = true;
    }),
    readPixels(cubeUrl, signal).then(({ width, height, pixels }) => {
      const faceLength = width * height * 4;
      cube.images = Array.from({ length: 6 }, (_, face) => new DataTexture(
        pixels.subarray(face * faceLength, (face + 1) * faceLength),
        width, height, RGBAFormat, HalfFloatType,
      ));
      cube.needsUpdate = true;
    }),
  ]).then(() => undefined);
  return { environment, cube, ready };
};

export const loadRoughGlassRelief = (signal: AbortSignal) => {
  const texture = makeTexture();
  const ready = readPixels(reliefUrl, signal).then(({ width, height, pixels }) => {
    texture.image = { data: pixels, width, height };
    texture.needsUpdate = true;
  });
  return { texture, ready };
};

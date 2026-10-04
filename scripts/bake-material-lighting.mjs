// Run after changing lightingTuning.environment or the default wave parameters.
// Uses Playwright only as an offline asset compiler; never opens the website.
// MATERIAL_BAKE_PLAYWRIGHT may point to an existing Playwright entry module.
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, dirname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { lightingTuning, roughGlassTuning } from '../src/scripts/materials/config.ts';
import { roughGlassReliefShader } from '../src/scripts/materials/rough-glass-relief.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = await import(process.env.MATERIAL_BAKE_PLAYWRIGHT
  ? pathToFileURL(process.env.MATERIAL_BAKE_PLAYWRIGHT).href
  : 'playwright');
const server = createServer(async (request, response) => {
  const files = {
    '/three.js': 'node_modules/three/build/three.module.js',
    '/three.core.js': 'node_modules/three/build/three.core.js',
  };
  try {
    if (request.url === '/') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><title>Offline material asset compiler</title>');
    } else if (files[request.url]) {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(await readFile(resolve(root, files[request.url])));
    } else {
      response.writeHead(404).end();
    }
  } catch (error) {
    response.writeHead(500).end(String(error));
  }
});
await new Promise((accept, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', accept);
});
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    channel: process.env.MATERIAL_BAKE_BROWSER || 'chrome',
    // Baking runs in software so it does not monopolize the desktop GPU.
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const assets = await page.evaluate(async ({ lighting, rough, reliefShader }) => {
    const T = await import('/three.js');
    const renderer = new T.WebGLRenderer({ antialias: false });
    renderer.toneMapping = T.NoToneMapping;
    const gl = renderer.getContext();
    const output = [];
    const capture = (name, target, faces = 1) => {
      const data = [];
      for (let face = 0; face < faces; face++) {
        const pixels = new Float32Array(target.width * target.height * 4);
        renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height,
          pixels, faces === 6 ? face : undefined);
        if (gl.getError() !== gl.NO_ERROR || !pixels.some(value => value !== 0)) {
          throw new Error(`Failed to read ${name}`);
        }
        for (const value of pixels) {
          if (!Number.isFinite(value)) throw new Error(`Non-finite data in ${name}`);
          data.push(T.DataUtils.toHalfFloat(value));
        }
      }
      output.push({ name, width: target.width, height: target.height, faces, data });
    };
    const quadScene = new T.Scene();
    const camera = new T.Camera();
    const quad = new T.Mesh(new T.PlaneGeometry(2, 2));
    quadScene.add(quad);
    const vertexShader = `varying vec2 vUv; void main(){
      vUv=uv; gl_Position=vec4(position.xy,0.0,1.0);
    }`;
    const target = new T.WebGLRenderTarget(128, 192, { type: T.FloatType, depthBuffer: false });
    quad.material = new T.ShaderMaterial({
      uniforms: {
        uWaveScale: { value: rough.waveScale },
        uWaveRandomness: { value: rough.waveRandomness },
        uWaveAmplitude: { value: rough.waveAmplitude },
      },
      vertexShader,
      fragmentShader: `precision highp float;
        varying vec2 vUv;
        uniform float uWaveScale, uWaveRandomness, uWaveAmplitude;
        ${reliefShader}
        void main(){
          vec2 stepSize=vec2(.0045,.003);
          float c=hammeredHeight(vUv);
          float l=hammeredHeight(vUv-vec2(stepSize.x,0.0));
          float r=hammeredHeight(vUv+vec2(stepSize.x,0.0));
          float d=hammeredHeight(vUv-vec2(0.0,stepSize.y));
          float u=hammeredHeight(vUv+vec2(0.0,stepSize.y));
          gl_FragColor=vec4(c,(r-l)/(stepSize.x*2.0),
            (u-d)/(stepSize.y*2.0),l+r+d+u-c*4.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    renderer.setRenderTarget(target);
    renderer.render(quadScene, camera);
    capture('rough-glass-relief', target);
    quad.material.dispose();
    target.dispose();

    const environment = new T.Scene();
    environment.background = new T.Color(lighting.environment.background);
    const addPanel = ({ color, position, size, intensity = 1 }) => {
      const panel = new T.Mesh(new T.PlaneGeometry(...size), new T.MeshBasicMaterial({
        color: new T.Color(color).multiplyScalar(intensity),
        side: T.DoubleSide, toneMapped: false,
      }));
      panel.position.set(...position);
      panel.lookAt(0, 0, 0);
      environment.add(panel);
    };
    addPanel(lighting.environment.keyPanel);
    addPanel(lighting.environment.glintPanel);
    addPanel(lighting.environment.fillPanel);
    // Matches .home-hero__cases::before background-color in home-hero.css.
    addPanel({ color: 0x1555c8, position: [0, -1.8, -5.5], size: [10, 5], intensity: 1.15 });
    const pmrem = new T.PMREMGenerator(renderer);
    const filtered = pmrem.fromScene(environment, .008, .1, 100, { size: 64 });
    // Read a float copy: readPixels(HALF_FLOAT) is not portable across drivers.
    const copy = new T.WebGLRenderTarget(filtered.width, filtered.height, {
      type: T.FloatType, depthBuffer: false,
    });
    quad.material = new T.ShaderMaterial({
      uniforms: { source: { value: filtered.texture } }, vertexShader,
      fragmentShader: `uniform sampler2D source; varying vec2 vUv;
        void main(){gl_FragColor=texture2D(source,vUv);}`,
      depthTest: false, depthWrite: false,
    });
    renderer.setRenderTarget(copy);
    renderer.render(quadScene, camera);
    capture('environment-pmrem', copy);
    quad.material.dispose();
    copy.dispose();
    filtered.dispose();
    pmrem.dispose();

    addPanel({ color: 0x020304, position: [5.5, 1, 6.5], size: [2.2, 4.8] });
    addPanel({ color: 0x010101, position: [0, -5.5, 4], size: [6, 1.8] });
    addPanel({ color: 0xffffff, position: [-3.8, 4.8, 6], size: [6, 7], intensity: 1.8 });
    const cube = new T.WebGLCubeRenderTarget(64, { type: T.FloatType });
    new T.CubeCamera(.1, 50, cube).update(renderer, environment);
    capture('environment-cube', cube, 6);
    cube.dispose();
    environment.traverse(object => {
      if (object.isMesh) { object.geometry.dispose(); object.material.dispose(); }
    });
    quad.geometry.dispose();
    renderer.dispose();
    return output;
  }, { lighting: lightingTuning, rough: roughGlassTuning, reliefShader: roughGlassReliefShader });
  for (const { name, width, height, faces, data } of assets) {
    // Fixed little-endian header followed by RGBA float16 pixels in GL row order.
    const bytes = Buffer.alloc(12 + data.length * 2);
    bytes.writeUInt32LE(width, 0);
    bytes.writeUInt32LE(height, 4);
    bytes.writeUInt32LE(faces, 8);
    data.forEach((value, index) => bytes.writeUInt16LE(value, 12 + index * 2));
    const compressed = gzipSync(bytes, { level: 9 });
    await writeFile(resolve(root, `src/assets/materials/${name}.bin.gz`), compressed);
    console.log(`${name}: ${width}x${height}, ${faces} face(s), ${compressed.length} bytes`);
  }
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}

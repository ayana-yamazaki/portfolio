import type { WebGLRenderer } from 'three';

export type RenderDiagnostics = {
  scheduledFrames: number;
  renderedFrames: number;
  coalescedRequests: number;
  continuousFrames: number;
  lastFrameMs: number;
  frameIntervalMs: number | null;
  gpuFrameMs: number | null;
  maxFrameMs: number;
  drawCalls: number;
  triangles: number;
  pixelRatio: number;
  pixelCount: number;
  budgetExceeded: boolean;
};

type HarnessOptions = {
  canvas: HTMLCanvasElement;
  renderer: WebGLRenderer;
  maxPixelRatio: number;
  maxPixelCount: number;
  maxContinuousFrames: number;
  maxDrawCalls: number;
  maxTriangles: number;
  onFrameComplete?: (diagnostics: RenderDiagnostics) => void;
};

export const createRenderHarness = ({
  canvas,
  renderer,
  maxPixelRatio: initialMaxPixelRatio,
  maxPixelCount: initialMaxPixelCount,
  maxContinuousFrames,
  maxDrawCalls,
  maxTriangles,
  onFrameComplete,
}: HarnessOptions) => {
  let disposed = false;
  let frameId: number | null = null;
  let maxPixelRatio = initialMaxPixelRatio;
  let maxPixelCount = initialMaxPixelCount;
  let insideFrame = false;
  let previousFrameAt: number | null = null;
  const gl = renderer.getContext();
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2') as {
    TIME_ELAPSED_EXT: number;
    GPU_DISJOINT_EXT: number;
  } | null;
  const pendingQueries: WebGLQuery[] = [];
  const readGpuTime = () => {
    if (!timer || pendingQueries.length === 0) return null;
    if (gl.getParameter(timer.GPU_DISJOINT_EXT)) {
      pendingQueries.splice(0).forEach(query => gl.deleteQuery(query));
      return null;
    }
    let elapsed: number | null = null;
    while (pendingQueries.length && gl.getQueryParameter(
      pendingQueries[0], gl.QUERY_RESULT_AVAILABLE,
    )) {
      const query = pendingQueries.shift()!;
      // Only read completed queries. Never wait/finish the GPU to measure it.
      elapsed = Math.max(elapsed ?? 0, gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
    }
    return elapsed;
  };
  const diagnostics: RenderDiagnostics = {
    scheduledFrames: 0,
    renderedFrames: 0,
    coalescedRequests: 0,
    continuousFrames: 0,
    lastFrameMs: 0,
    frameIntervalMs: null,
    gpuFrameMs: null,
    maxFrameMs: 0,
    drawCalls: 0,
    triangles: 0,
    pixelRatio: 1,
    pixelCount: 0,
    budgetExceeded: false,
  };
  if (import.meta.env.DEV) {
    Object.assign(canvas, { materialsPbrDiagnostics: diagnostics });
  }

  const resolvePixelRatio = (width: number, height: number, devicePixelRatio: number) => {
    const pixelBudgetRatio = Math.sqrt(maxPixelCount / Math.max(width * height, 1));
    return Math.min(devicePixelRatio || 1, maxPixelRatio, pixelBudgetRatio);
  };

  const resize = (width: number, height: number, devicePixelRatio: number) => {
    const pixelRatio = resolvePixelRatio(width, height, devicePixelRatio);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    diagnostics.pixelRatio = pixelRatio;
    diagnostics.pixelCount = Math.round(width * height * pixelRatio * pixelRatio);
    return pixelRatio;
  };

  const schedule = (render: () => void) => {
    if (disposed) return false;
    if (frameId !== null) {
      diagnostics.coalescedRequests += 1;
      return false;
    }
    diagnostics.scheduledFrames += 1;
    const continuous = insideFrame;
    frameId = requestAnimationFrame((frameAt) => {
      frameId = null;
      if (disposed) return;
      diagnostics.frameIntervalMs = continuous && previousFrameAt !== null
        ? frameAt - previousFrameAt : null;
      previousFrameAt = frameAt;
      diagnostics.gpuFrameMs = readGpuTime();
      const query = timer && pendingQueries.length < 3 ? gl.createQuery() : null;
      if (query && timer) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      const startedAt = performance.now();
      insideFrame = true;
      try {
        render();
      } finally {
        insideFrame = false;
        if (query && timer) {
          gl.endQuery(timer.TIME_ELAPSED_EXT);
          pendingQueries.push(query);
        }
      }
      const frameMs = performance.now() - startedAt;
      diagnostics.renderedFrames += 1;
      diagnostics.lastFrameMs = frameMs;
      diagnostics.maxFrameMs = Math.max(diagnostics.maxFrameMs, frameMs);
      diagnostics.drawCalls = renderer.info.render.calls;
      diagnostics.triangles = renderer.info.render.triangles;
      diagnostics.budgetExceeded = diagnostics.budgetExceeded
        || diagnostics.drawCalls > maxDrawCalls
        || diagnostics.triangles > maxTriangles
        || diagnostics.pixelCount > maxPixelCount;
      onFrameComplete?.(diagnostics);
    });
    return true;
  };

  const setQualityLimits = (
    nextMaxPixelRatio: number,
    nextMaxPixelCount: number,
  ) => {
    maxPixelRatio = Math.max(.75, nextMaxPixelRatio);
    maxPixelCount = Math.max(1, nextMaxPixelCount);
  };

  const resetAnimationBudget = () => {
    diagnostics.continuousFrames = 0;
  };

  const allowNextAnimationFrame = () => {
    diagnostics.continuousFrames += 1;
    if (diagnostics.continuousFrames <= maxContinuousFrames) return true;
    diagnostics.budgetExceeded = true;
    return false;
  };

  const dispose = () => {
    disposed = true;
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
    pendingQueries.splice(0).forEach(query => gl.deleteQuery(query));
    delete (canvas as HTMLCanvasElement & { materialsPbrDiagnostics?: RenderDiagnostics }).materialsPbrDiagnostics;
  };

  return {
    diagnostics,
    resolvePixelRatio,
    resize,
    schedule,
    setQualityLimits,
    resetAnimationBudget,
    allowNextAnimationFrame,
    dispose,
  };
};

export type RenderHarness = ReturnType<typeof createRenderHarness>;

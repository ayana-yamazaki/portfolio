// Shared by the offline baker and opt-in development controls only.
export const roughGlassNoiseShader = `
  vec2 roughGlassHash(vec2 point){
    vec3 seed=fract(
      vec3(point.xyx)*vec3(.1031,.103,.0973)
    );
    seed+=dot(seed,seed.yzx+33.33);
    return fract((seed.xx+seed.yz)*seed.zy);
  }

  float roughGlassValueNoise(vec2 point){
    vec2 cell=floor(point);
    vec2 localPosition=fract(point);
    vec2 blend=localPosition*localPosition*localPosition
      *(localPosition*(localPosition*6.0-15.0)+10.0);
    float bottomLeft=roughGlassHash(cell).x;
    float bottomRight=roughGlassHash(cell+vec2(1.0,0.0)).x;
    float topLeft=roughGlassHash(cell+vec2(0.0,1.0)).x;
    float topRight=roughGlassHash(cell+vec2(1.0,1.0)).x;
    return mix(
      mix(bottomLeft,bottomRight,blend.x),
      mix(topLeft,topRight,blend.x),
      blend.y
    );
  }

  float roughGlassFbm(vec2 point){
    float value=0.0;
    float amplitude=.56;
    mat2 rotation=mat2(.8,-.6,.6,.8);
    for(int octave=0;octave<4;octave++){
      value+=roughGlassValueNoise(point)*amplitude;
      point=rotation*point*1.82+vec2(3.7,6.2);
      amplitude*=.42;
    }
    return value;
  }

`;

export const roughGlassReliefShader = `
${roughGlassNoiseShader}
  float localLiquidWave(
    vec2 point,
    vec2 center,
    vec2 direction,
    float frequency,
    float radius,
    float phase
  ){
    vec2 delta=point-center;
    vec2 waveDirection=normalize(direction);
    vec2 waveNormal=vec2(-waveDirection.y,waveDirection.x);
    float envelope=exp(
      -dot(delta,delta)/max(radius*radius*1.8,.0001)
    );
    float randomFlowA=roughGlassFbm(
      point*vec2(4.7,5.3)+center*11.7+phase
    )-.5;
    float randomFlowB=roughGlassFbm(
      point.yx*vec2(8.1,6.4)+center.yx*7.9-phase
    )-.5;
    float localBend=(
      randomFlowA*4.2
      +randomFlowB*2.1
      +sin(dot(delta,waveNormal)*frequency*.19+phase)*.32
    )*uWaveRandomness;
    float wavePhase=
      dot(delta,waveDirection)*frequency
      +localBend
      +phase;
    float shapedWave=
      sin(wavePhase)
      +sin(wavePhase*2.0+localBend*.34)*.2
      +sin(wavePhase*3.0-phase*.27)*.055;
    return shapedWave*envelope;
  }

  float hammeredHeight(vec2 uv){
    vec2 surfacePoint=(
      (uv-vec2(.5))*uWaveScale+vec2(.5)
    )*vec2(1.0,1.46);
    vec2 surfaceWarp=vec2(
      roughGlassFbm(surfacePoint*3.1+vec2(1.7,5.3)),
      roughGlassFbm(surfacePoint*3.3+vec2(7.1,2.4))
    )-.5;
    vec2 warpedPoint=surfacePoint
      +surfaceWarp*.035*(.4+uWaveRandomness*.6);
    float waveHeight=0.0;
    waveHeight+=localLiquidWave(
      warpedPoint,
      vec2(.08,1.31),
      vec2(.91,-.42),
      31.0,
      .58,
      .7
    )*.92;
    waveHeight+=localLiquidWave(
      warpedPoint,
      vec2(.82,1.18),
      vec2(-.56,-.83),
      37.0,
      .52,
      2.1
    )*.78;
    waveHeight+=localLiquidWave(
      warpedPoint,
      vec2(.24,.87),
      vec2(.38,-.93),
      34.0,
      .47,
      4.3
    )*.86;
    waveHeight+=localLiquidWave(
      warpedPoint,
      vec2(.76,.72),
      vec2(-.95,.31),
      41.0,
      .5,
      1.4
    )*.7;
    waveHeight+=localLiquidWave(
      warpedPoint,
      vec2(.1,.38),
      vec2(.74,.67),
      36.0,
      .46,
      5.6
    )*.8;
    waveHeight+=localLiquidWave(
      warpedPoint,
      vec2(.88,.24),
      vec2(-.31,.95),
      39.0,
      .49,
      3.2
    )*.74;
    waveHeight+=localLiquidWave(
      warpedPoint,
      vec2(.48,.52),
      vec2(.87,.5),
      29.0,
      .62,
      6.1
    )*.58;
    float quietSurface=
      roughGlassFbm(warpedPoint*7.4+vec2(2.8,8.1))-.5;
    return .5+(
      waveHeight*.052
      +quietSurface*.038
    )*uWaveAmplitude;
  }

`;

// R: height, GB: gradient, A: curvature. The default path is four texture
// lookups per surface fragment, with no procedural wave/noise evaluation.
export const roughGlassReliefSamplingShader = `
#ifdef PROCEDURAL_RELIEF
${roughGlassReliefShader}
  vec4 roughGlassRelief(vec2 uv){
    vec2 stepSize=vec2(.0045,.003);
    float center=hammeredHeight(uv);
    float left=hammeredHeight(uv-vec2(stepSize.x,0.0));
    float right=hammeredHeight(uv+vec2(stepSize.x,0.0));
    float down=hammeredHeight(uv-vec2(0.0,stepSize.y));
    float up=hammeredHeight(uv+vec2(0.0,stepSize.y));
    return vec4(center,(right-left)/(stepSize.x*2.0),
      (up-down)/(stepSize.y*2.0),left+right+down+up-center*4.0);
  }
#else
  uniform sampler2D uRelief;
  float hammeredHeight(vec2 uv){return texture2D(uRelief,uv).r;}
  vec4 roughGlassRelief(vec2 uv){return texture2D(uRelief,uv);}
#endif
`;

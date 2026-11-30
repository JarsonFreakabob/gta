export function texturePolicy(nativeBC, decoderAvailable, mode = 'auto') {
  const fallback = mode === 'force' || (mode === 'auto' && !nativeBC);
  return {allowed:fallback ? !!decoderAvailable : !!nativeBC, fallback};
}

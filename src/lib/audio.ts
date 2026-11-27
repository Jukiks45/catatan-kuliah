/**
 * Windows "Stereo Mix", VB-Cable, BlackHole, and similar loopback devices
 * expose the system output as an input. They must bypass the microphone DSP
 * chain (AEC/NS/AGC); otherwise Chrome can cancel or muffle the very audio we
 * are trying to capture.
 */
const LOOPBACK_PATTERN =
  /stereo\s*mix|what\s*u\s*hear|what\s*you\s*hear|loopback|wave\s*out|waveout|cable\s*output|virtual\s*audio|monitor\s*of|blackhole|soundflower|aggregate/i;

export function isLoopbackLabel(label?: string | null): boolean {
  return Boolean(label && LOOPBACK_PATTERN.test(label));
}

export function deviceLabelFor(
  devices: MediaDeviceInfo[],
  deviceId?: string,
): string {
  const wanted = deviceId || "default";
  return devices.find((device) => device.deviceId === wanted)?.label ?? "";
}

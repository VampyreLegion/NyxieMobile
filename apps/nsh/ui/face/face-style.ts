import { signal } from "nsh";

/** Global eye style overrides persisted in pet settings ("default" = follow each recipe). */
export interface FaceStyle {
  tint: string;
  shape: string;
}

const style = signal<FaceStyle>({ tint: "default", shape: "default" });

export function faceStyle(): FaceStyle {
  return style();
}

export function applyFaceStyle(settings: { eyeTint?: string; eyeStyle?: string } | null | undefined): void {
  style.set({
    tint: typeof settings?.eyeTint === "string" && settings.eyeTint ? settings.eyeTint : "default",
    shape: typeof settings?.eyeStyle === "string" && settings.eyeStyle ? settings.eyeStyle : "default",
  });
}

export function resolveFaceTint(base: string): string {
  const tint = style().tint;
  return tint && tint !== "default" ? tint : base;
}

export function resolveFaceShape(base: string): string {
  const shape = style().shape;
  return shape && shape !== "default" ? shape : base;
}

import type { Environment } from "../core/types";

/** 例: "Chrome 140" */
export function browserName(userAgent: string): string {
  const edge = /Edg\/(\d+)/.exec(userAgent);
  if (edge) return `Edge ${edge[1]}`;
  const chrome = /Chrome\/(\d+)/.exec(userAgent);
  return chrome ? `Chrome ${chrome[1]}` : "Chrome";
}

export function osName(userAgent: string): string | null {
  if (userAgent.includes("Windows")) return "Windows";
  if (userAgent.includes("Mac OS X")) return "macOS";
  if (userAgent.includes("CrOS")) return "ChromeOS";
  return userAgent.includes("Linux") ? "Linux" : null;
}

export function currentEnvironment(): Environment {
  return {
    viewport: { width: innerWidth, height: innerHeight },
    browser: browserName(navigator.userAgent),
    os: osName(navigator.userAgent),
  };
}

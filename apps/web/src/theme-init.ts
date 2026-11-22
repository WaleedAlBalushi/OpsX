// Applies the saved theme before React renders (no flash). A per-viewer convenience only.
let saved: string | null = null;
try {
  saved = localStorage.getItem("opsx-theme");
} catch {
  saved = null;
}
const dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
document.documentElement.classList.toggle("dark", dark);

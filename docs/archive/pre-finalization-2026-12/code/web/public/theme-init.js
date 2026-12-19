// Applied before the app loads to avoid a flash of the wrong theme. Kept as a file so the CSP can forbid inline scripts.
try {
  var t = localStorage.getItem("opsx-theme");
  document.documentElement.dataset.theme =
    t === "light" || t === "dark"
      ? t
      : matchMedia("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark";
} catch (e) {
  document.documentElement.dataset.theme = "dark";
}

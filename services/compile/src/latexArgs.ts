/** PDF compiler arguments — keep shell-escape off (#47 S6). */
export const LATEX_ARGS = [
  "-interaction=nonstopmode",
  "-halt-on-error",
  "-no-shell-escape",
  "--nosocket",
  "main.tex",
] as const;

/** XeLaTeX argv after binary — keep shell-escape off (#47 S6). */
export const XELATEX_ARGS = [
  "-interaction=nonstopmode",
  "-halt-on-error",
  "-no-shell-escape",
  "main.tex",
] as const;

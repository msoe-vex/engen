/**
 * Global constants for the Engineering Notebook project structure.
 */

const DATA_DIR = "data";
export const ENTRIES_DIR = `${DATA_DIR}/entries`;
export const ASSETS_DIR = `${DATA_DIR}/assets`;
export const ASSETS_ORIGINAL_DIR = `${ASSETS_DIR}/original`;
export const ASSETS_COMPRESSED_DIR = `${ASSETS_DIR}/compressed`;
export const NOTEBOOK_VERSION = 4;
export const GITHUB_ISSUES_URL = "https://github.com/msoe-vex/engen/issues/new";

// Human-readable labels for TipTap resource node types used in validation messages
export const TYPE_LABELS: Record<string, string> = {
	image: "image",
	table: "table",
	codeBlock: "codeBlock",
	rawLatex: "latexBlock",
	heading: "heading",
};

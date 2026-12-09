import { Extension } from "@tiptap/core";

const NOTEBOOK_TITLE_ATTR = "notebookTitle";

export const NotebookDocAttrs = Extension.create({
  name: "notebookDocAttrs",
  addGlobalAttributes() {
    return [
      {
        types: ["doc"],
        attributes: {
          [NOTEBOOK_TITLE_ATTR]: {
            default: "",
            parseHTML: (element) => element.getAttribute("data-notebook-title") || "",
            renderHTML: (attributes) => {
              if (!attributes[NOTEBOOK_TITLE_ATTR]) return {};
              return { "data-notebook-title": attributes[NOTEBOOK_TITLE_ATTR] };
            },
          },
        },
      },
    ];
  },
});

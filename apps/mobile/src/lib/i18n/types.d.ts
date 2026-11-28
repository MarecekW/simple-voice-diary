import "i18next";
import type { resources } from "./resources";

// Makes t("…") keys type-checked against the English catalog.
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: (typeof resources)["en"];
  }
}

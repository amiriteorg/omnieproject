import { type DesktopUi, type FirstUi, type Lang, loadDesktopUi, loadedDesktopUi } from "@omnie/localization";
import { type ComponentType, createElement, type FunctionComponent, use } from "react";
import { storedLang } from "../lib/lang.ts";
import { retryable } from "./retryable.ts";

type Worded = { readonly t: DesktopUi; readonly lang: Lang };

/**
 * A view that loads when it is opened (`retryable`), given all of its language's words: the first screen has only those it
 * says itself (`FirstUi`), and the rest are fetched beside the first view that is asked for. They stay, so a view opened
 * later has them at once. Words that can't be had are a view that can't be loaded: the same message, asked for again the
 * same way.
 */
export function worded<P extends Worded>(load: () => Promise<ComponentType<P>>) {
  type Given = Omit<P, "t"> & { readonly t: FirstUi };
  return retryable<FunctionComponent<Given>>(async () => {
    // Asked for together, not one after the other. A failure is said where they are used.
    loadDesktopUi(storedLang()).catch(() => {});
    const View = await load();
    return {
      default: (props: Given) => {
        const { lang } = props as unknown as Worded;
        const t = loadedDesktopUi(lang) ?? use(loadDesktopUi(lang));
        return createElement(View, { ...props, t } as unknown as P);
      },
    };
  });
}

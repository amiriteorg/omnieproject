import { Panel } from "@/components/panel.tsx";

/** A grid's place while its code is fetched, so what stands under it doesn't jump. */
export const GridComing = () => <Panel as="div" aria-busy="true" className="min-h-[420px]" />;

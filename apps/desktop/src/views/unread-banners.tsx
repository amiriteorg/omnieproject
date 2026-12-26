import { type DesktopUi, fill, formatMoney, type Lang } from "@omnie/localization";
import { LINK } from "../components/page.tsx";
import { errorText } from "../components.tsx";

type Total = { readonly count: number; readonly total: string | null };

/** What of the person's own work can't be read, or has no project to stand on, said on every place (app.tsx). Rare, so it is no
 * part of the first screen. */
export function UnreadBanners({
  t,
  lang,
  edits,
  shared,
  again,
  commitments,
  orphans,
  showOrphans,
  renumbered,
  closes,
  phases,
}: {
  t: DesktopUi;
  lang: Lang;
  edits: boolean;
  /** Why what the office shares can't be fetched, or null: one banner for its commitments, phases and closes. */
  shared: string | null;
  again: () => Promise<void>;
  commitments: boolean;
  /** Commitments whose project is gone. */
  orphans: Total;
  /** Null where they are shown already. */
  showOrphans: (() => void) | null;
  /** Commitments whose project has a new number; `open` null on that project's own page. */
  renumbered: readonly (Total & { readonly key: string; readonly now: string; readonly open: (() => void) | null })[];
  /** The files of months' closes. */
  closes: readonly string[];
  phases: boolean;
}) {
  return (
    <>
      {/* Edits that can't be read: the sheets' own figures are shown, and said to be. */}
      {edits ? (
        <p className="banner warning" role="status">
          {t.adjust.unreadableBanner}
        </p>
      ) : null}
      {shared !== null ? (
        <p className="banner warning shared-unread" role="status">
          {t.shared.unread} {errorText(t, shared)}{" "}
          <button type="button" className={LINK} onClick={() => void again()}>
            {t.app.tryAgain}
          </button>
        </p>
      ) : null}
      {/* Commitments that can't be read: the forecasts are missing, each saying why, and this says so once. */}
      {commitments && shared === null ? (
        <p className="banner warning" role="status">
          {t.commitments.unreadableBanner}
        </p>
      ) : null}
      {orphans.count > 0 ? (
        <p className="banner warning commitments-orphans" role="status">
          {fill(orphans.count === 1 ? t.commitments.orphansBannerOne : t.commitments.orphansBanner, {
            count: orphans.count,
            amount: orphans.total === null ? "–" : formatMoney(lang, orphans.total, "DKK"),
          })}{" "}
          {showOrphans === null ? null : (
            <button type="button" className={LINK} onClick={showOrphans}>
              {t.commitments.orphansShow}
            </button>
          )}
        </p>
      ) : null}
      {renumbered.map((o) => (
        <p key={o.key} className="banner warning commitments-renumbered-banner" role="status">
          {fill(o.count === 1 ? t.commitments.renumberedBannerOne : t.commitments.renumberedBanner, {
            count: o.count,
            amount: o.total === null ? "–" : formatMoney(lang, o.total, "DKK"),
            before: o.key.slice(5),
            now: o.now,
          })}{" "}
          {o.open === null ? null : (
            <button type="button" className={LINK} onClick={o.open}>
              {fill(t.commitments.toProject, { now: o.now })}
            </button>
          )}
        </p>
      ))}
      {/* Months' closes that can't be read, each file by name: left as they are; the other months are used. */}
      {closes.length > 0 ? (
        <p className="banner warning closes-unreadable" role="status">
          {closes.length === 1
            ? fill(t.closes.unreadableOne, { file: closes[0] ?? "" })
            : fill(t.closes.unreadableMany, { count: closes.length, files: closes.join(", ") })}
        </p>
      ) : null}
      {/* Phases that can't be read: none is shown or guessed, and the file is left as it is. */}
      {phases && shared === null ? (
        <p className="banner warning" role="status">
          {t.phases.unreadableBanner}
        </p>
      ) : null}
    </>
  );
}

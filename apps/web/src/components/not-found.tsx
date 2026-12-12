import { Link } from "@tanstack/react-router";
import { useI18n } from "../lib/i18n.tsx";

export function NotFound() {
  const { t } = useI18n();
  return (
    <div className="border border-line bg-surface p-6">
      <p className="font-medium">{t.app.pageNotFound}</p>
      <Link to="/" className="mt-2 inline-block text-ember hover:underline">
        {t.app.toOverview}
      </Link>
    </div>
  );
}

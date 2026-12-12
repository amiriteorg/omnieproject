import { useState } from "react";
import { AssumptionTable } from "../components/assumption-table.tsx";
import { ChangeOrderTable } from "../components/change-order-table.tsx";
import { Failed, Loading, PageTitle, Section, Segmented } from "../components/ui.tsx";
import { useChangeOrders } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";

type Filter = "pending" | "approved" | "all";

export function ChangeOrdersPage() {
  const { t } = useI18n();
  const q = useChangeOrders();
  const [filter, setFilter] = useState<Filter>("pending");
  if (q.isPending) return <Loading />;
  if (q.isError) return <Failed error={q.error} retry={() => q.refetch()} />;
  const isPending = (s: string) => s === "submitted" || s === "disputed" || s === "draft";
  const counts = {
    pending: q.data.items.filter((i) => isPending(i.status)).length,
    approved: q.data.items.filter((i) => i.status === "approved").length,
  };
  const rows = q.data.items.filter((i) => filter === "all" || (filter === "pending" ? isPending(i.status) : i.status === "approved"));
  return (
    <div className="fade-in space-y-5">
      <PageTitle title={t.changeOrders.title} />
      <Section
        className="[&>div]:p-0"
        aside={
          <Segmented
            label={t.changeOrders.filterStatus}
            value={filter}
            onChange={setFilter}
            options={[
              { value: "pending", label: `${t.figures.pending} ${counts.pending}` },
              { value: "approved", label: `${t.changeOrders.statuses.approved} ${counts.approved}` },
              { value: "all", label: t.app.all },
            ]}
          />
        }
      >
        <ChangeOrderTable rows={rows} />
      </Section>
      <Section title={t.changeOrders.assumptions} className="[&>div]:p-0">
        <p className="border-b border-line px-4 py-2.5 text-[12px] text-muted">{t.changeOrders.assumptionsIntro}</p>
        <AssumptionTable rows={q.data.assumptions} showProject />
      </Section>
    </div>
  );
}

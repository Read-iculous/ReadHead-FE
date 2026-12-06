import { translate as t, useInterfaceLanguage } from "@/shared/i18n";
import { useId, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "./ui/button";
export interface ListFilterValue {
  from: string;
  to: string;
  domain: string;
}
export const emptyFilters: ListFilterValue = { from: "", to: "", domain: "" };
export function filterParams(value: ListFilterValue) {
  const params = new URLSearchParams();
  if (value.from && value.to) {
    params.set("from", value.from);
    params.set("to", value.to);
  }
  if (value.domain) params.set("domain", value.domain);
  return params.size ? `&${params.toString()}` : "";
}
export function ListFilters({
  value,
  onApply,
}: {
  value: ListFilterValue;
  onApply: (value: ListFilterValue) => void;
}) {
  useInterfaceLanguage();
  const id = useId();
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState("");
  return (
    <details className="list-filters">
      <summary>
        <SlidersHorizontal size={13} />
        {t("Bộ lọc")} {value.from || value.domain ? t("· đang áp dụng") : ""}
      </summary>
      <form
        className="form-stack mt-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (
            Boolean(draft.from) !== Boolean(draft.to) ||
            (draft.from &&
              (draft.to < draft.from ||
                (Date.parse(draft.to) - Date.parse(draft.from)) / 86400000 >
                  366))
          ) {
            setError(
              t(
                "Chọn đủ ngày bắt đầu và kết thúc, trong khoảng tối đa 366 ngày.",
              ),
            );
            return;
          }
          setError("");
          onApply({ ...draft, domain: draft.domain.trim() });
        }}
      >
        <div className="date-fields">
          <label htmlFor={`${id}-from`}>
            {t("Từ ngày")}
            <input
              id={`${id}-from`}
              type="date"
              value={draft.from}
              onChange={(event) =>
                setDraft({ ...draft, from: event.target.value })
              }
            />
          </label>
          <label htmlFor={`${id}-to`}>
            {t("Đến ngày")}
            <input
              id={`${id}-to`}
              type="date"
              value={draft.to}
              min={draft.from}
              onChange={(event) =>
                setDraft({ ...draft, to: event.target.value })
              }
            />
          </label>
        </div>
        <label htmlFor={`${id}-domain`}>{t("Tên miền nguồn")}</label>
        <input
          id={`${id}-domain`}
          value={draft.domain}
          onChange={(event) =>
            setDraft({ ...draft, domain: event.target.value })
          }
          placeholder="example.com"
          maxLength={255}
          pattern={"[^/:\\s]+"}
        />
        <p className="helper">
          {t("Lọc theo ngày UTC và tên miền, không nhập URL.")}
        </p>
        {error && (
          <p className="turn-error" role="alert">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <Button size="small" variant="outline">
            {t("Áp dụng")}
          </Button>
          <Button
            size="small"
            variant="ghost"
            type="button"
            onClick={() => {
              setDraft(emptyFilters);
              setError("");
              onApply(emptyFilters);
            }}
          >
            {t("Đặt lại")}
          </Button>
        </div>
      </form>
    </details>
  );
}

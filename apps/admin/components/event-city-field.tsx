"use client";

import { type ComponentProps, useEffect, useMemo, useState } from "react";
import type { UseFormReturn } from "react-hook-form";
import { useTranslations } from "next-intl";
import { Button, Checkbox, Input, NativeSelect } from "@ds/design-system";
import { Combobox, type ComboboxOption } from "@ds/design-system/blocks";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@ds/design-system/form";
import type { EventAdminDetail, SettlementSearchItem } from "@ds/schemas";
import type { SlotProps } from "@/components/combobox-slot-props";
import {
  cityIsOptional,
  cityZoneWasChosenFor,
  type CityZone,
  type EventTimeZone,
  fetchEventTimeZones,
  fetchSettlementPage,
  settlementLabel,
  timeZoneOption,
} from "@/lib/event-city";
import { typedInstant } from "@/lib/event-time";
import type { EventFormFields } from "@/lib/form-schemas";
import { useServerCombobox } from "@/lib/use-server-combobox";

type EventForm = UseFormReturn<EventFormFields>;

/**
 * «Город проведения» of an in-person or hybrid event (007 EARS-26, #2547): a
 * settlement of the reference book, which brings its zone, or — abroad, or while
 * the book does not know the place — a typed name with a zone of the server's
 * list. It stands beside the format because the two decide how the time is read.
 */
export function EventCityField({
  form,
  detail,
}: {
  form: EventForm;
  detail?: EventAdminDetail;
}) {
  const t = useTranslations("events.city");
  const inPerson = form.watch("participationFormat") === "offline";
  const typed = form.watch("cityTyped");
  const settlementId = form.watch("settlementId");
  const venueCity = form.watch("venueCity");
  const zone = form.watch("venueTimeZone");
  const [picked, setPicked] = useState<SettlementSearchItem | null>(null);
  const [zoneChosen, setZoneChosen] = useState<CityZone | null>(null);
  // Once saved, the zone belongs to the stored city, whatever it was chosen for.
  useEffect(
    () => setZoneChosen(null),
    [detail?.venueCity, detail?.venueTimeZone],
  );
  const zoneOf = typed
    ? cityZoneWasChosenFor(
        { venueCity, venueTimeZone: zone },
        zoneChosen,
        detail,
      )
    : null;

  const stored = detail?.settlement;
  const zones =
    picked?.id === settlementId
      ? picked.timeZones
      : stored?.id === settlementId
        ? stored.zones
        : [];
  const region =
    picked?.id === settlementId
      ? picked.region.title
      : stored?.id === settlementId
        ? stored.region
        : null;

  const choose = (city: {
    cityTyped: boolean;
    settlementId: string;
    venueCity: string;
    venueTimeZone: string;
  }) => {
    for (const [name, value] of Object.entries(city)) {
      form.setValue(name as keyof typeof city, value, {
        shouldDirty: true,
        shouldTouch: true,
      });
    }
    form.clearErrors(["venueCity", "venueTimeZone"]);
    // A time the clocks of one city skip exists by the clocks of another.
    if (form.getValues("startsAt")) void form.trigger("startsAt");
  };
  const optional = !inPerson || cityIsOptional(detail);
  const hint = !inPerson
    ? t("hybridHint")
    : venueCity
      ? t(detail?.origin === "legacy" ? "legacyHint" : "hint")
      : cityIsOptional(detail)
        ? t("noCityHint")
        : t("requiredHint");

  return (
    <div className="flex flex-col gap-4" data-testid="event-city">
      <FormField
        control={form.control}
        name="venueCity"
        render={({ field }) => (
          <FormItem>
            <FormLabel htmlFor="venueCity">{t("label")}</FormLabel>
            <FormControl>
              {typed ? (
                <Input
                  id="venueCity"
                  data-testid="event-city-name"
                  {...field}
                  onBlur={() => {
                    field.onBlur();
                    // A zone chosen before the name was typed.
                    if (zoneChosen && !zoneChosen.venueCity.trim())
                      setZoneChosen({ ...zoneChosen, venueCity });
                  }}
                />
              ) : (
                <SettlementCombobox
                  ref={field.ref}
                  value={settlementId || null}
                  label={
                    region && region !== venueCity
                      ? `${venueCity}, ${region}`
                      : venueCity
                  }
                  onPick={(settlement) => {
                    setPicked(settlement);
                    setZoneChosen({
                      venueCity: settlement.title,
                      venueTimeZone: settlement.timeZones[0] ?? "",
                    });
                    choose({
                      cityTyped: false,
                      settlementId: settlement.id,
                      venueCity: settlement.title,
                      venueTimeZone: settlement.timeZones[0] ?? "",
                    });
                  }}
                />
              )}
            </FormControl>
            <FormMessage>{hint}</FormMessage>
          </FormItem>
        )}
      />
      <Checkbox
        checked={typed}
        data-testid="event-city-typed"
        onChange={(e) =>
          choose(
            e.target.checked
              ? // The name and the zone stay; only the link to the book goes.
                {
                  cityTyped: true,
                  settlementId: "",
                  venueCity,
                  venueTimeZone: zone,
                }
              : {
                  cityTyped: false,
                  settlementId: "",
                  venueCity: "",
                  venueTimeZone: "",
                },
          )
        }
      >
        {t("typed")}
      </Checkbox>
      {!typed && settlementId && optional ? (
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="event-city-clear"
            onClick={() =>
              choose({
                cityTyped: false,
                settlementId: "",
                venueCity: "",
                venueTimeZone: "",
              })
            }
          >
            {t("clear")}
          </Button>
        </div>
      ) : null}
      {typed || (settlementId && zones.length !== 1) ? (
        <TimeZoneField
          form={form}
          zones={typed ? [] : zones}
          chosenFor={zoneOf}
          onChosen={(venueTimeZone) =>
            setZoneChosen({ venueCity, venueTimeZone })
          }
        />
      ) : null}
    </div>
  );
}

/** The type-ahead over the settlement book; every option names its region. */
function SettlementCombobox({
  value,
  label,
  onPick,
  ...slot
}: SlotProps & {
  value: string | null;
  /** The chosen city as the form holds it: a search answer may not carry it. */
  label: string;
  onPick: (settlement: SettlementSearchItem) => void;
}) {
  const t = useTranslations("events.city");
  const [found] = useState(() => new Map<string, SettlementSearchItem>());
  const [asked, setAsked] = useState(false);
  const settlements = useServerCombobox({
    fetchPage: async (args) => {
      const page = await fetchSettlementPage(args);
      for (const item of page.data) found.set(item.id, item);
      return page;
    },
    toOption: (item) => ({ id: item.id, label: settlementLabel(item) }),
  });
  const options: ComboboxOption[] =
    value && !settlements.options.some((option) => option.value === value)
      ? [{ value, label }, ...settlements.options]
      : settlements.options;
  return (
    <Combobox
      id="venueCity"
      data-testid="event-city-search"
      options={options}
      value={value}
      onValueChange={(id) => {
        const settlement = found.get(id);
        if (settlement) onPick(settlement);
      }}
      onSearchChange={(next) => {
        setAsked(next.trim() !== "");
        settlements.search(next);
      }}
      placeholder={t("placeholder")}
      searchLabel={t("search")}
      searchPlaceholder={t("searchPlaceholder")}
      emptyLabel={
        settlements.isError
          ? t("searchFailed")
          : !asked
            ? t("searchStart")
            : settlements.isLoading
              ? t("searching")
              : t("notFound")
      }
      showSearch
      {...slot}
    />
  );
}

/** The DS `Combobox` as the form's control: the trigger takes the form's ref. */
function SlottedCombobox({
  ref,
  ...props
}: ComponentProps<typeof Combobox> & SlotProps) {
  const slot: SlotProps = { ref };
  return <Combobox {...props} {...slot} />;
}

/**
 * «Часовой пояс города»: the zones of the region when it lives by several, the
 * server's whole list for a typed city.
 */
function TimeZoneField({
  form,
  zones,
  chosenFor,
  onChosen,
}: {
  form: EventForm;
  zones: string[];
  /** The other city the chosen zone belongs to; `null` while nothing is off. */
  chosenFor: string | null;
  onChosen: (timeZone: string) => void;
}) {
  const t = useTranslations("events.city");
  const [all, setAll] = useState<EventTimeZone[]>([]);
  const [failed, setFailed] = useState(false);
  const wholeList = zones.length === 0;
  useEffect(() => {
    let active = true;
    fetchEventTimeZones().then(
      (items) => {
        if (!active) return;
        setAll(items);
        setFailed(false);
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, []);

  const zone = form.watch("venueTimeZone");
  const startsAt = form.watch("startsAt");
  const at = typedInstant({
    startsAt,
    participationFormat: "offline",
    venueTimeZone: zone,
  })?.getTime();
  const options = useMemo(() => {
    const known = new Map(all.map((item) => [item.timeZone, item]));
    const names = wholeList ? all.map((item) => item.timeZone) : zones;
    // The stored zone stays offered under a spelling or a table that changed.
    const offered = zone && !names.includes(zone) ? [zone, ...names] : names;
    const instant = at === undefined ? new Date() : new Date(at);
    const list = offered.map((name) =>
      timeZoneOption(known.get(name) ?? { timeZone: name }, instant),
    );
    return wholeList
      ? list.sort((a, b) => a.label.localeCompare(b.label, "ru"))
      : list;
  }, [wholeList, all, zones.join(), zone, at]);

  const change = (next: string) => {
    onChosen(next);
    form.setValue("venueTimeZone", next, {
      shouldDirty: true,
      shouldTouch: true,
    });
    form.clearErrors("venueTimeZone");
    if (startsAt) void form.trigger("startsAt");
  };

  return (
    <FormField
      control={form.control}
      name="venueTimeZone"
      render={({ field }) => (
        <FormItem>
          <FormLabel htmlFor="venueTimeZone">{t("zone")}</FormLabel>
          <FormControl>
            {wholeList ? (
              <SlottedCombobox
                id="venueTimeZone"
                data-testid="event-city-zone"
                ref={field.ref}
                options={options}
                value={zone || null}
                onValueChange={change}
                placeholder={t("zonePlaceholder")}
                searchLabel={t("zoneSearch")}
                searchPlaceholder={t("zoneSearchPlaceholder")}
                emptyLabel={failed ? t("zonesFailed") : t("zoneNotFound")}
                showSearch
              />
            ) : (
              <NativeSelect
                id="venueTimeZone"
                data-testid="event-city-zone"
                {...field}
                onChange={(e) => change(e.target.value)}
              >
                {options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormControl>
          <FormMessage>
            {failed && wholeList
              ? t("zonesFailed")
              : wholeList
                ? t("zoneHint")
                : t("regionZonesHint")}
            {chosenFor && (
              <span className="block" data-testid="event-city-zone-check">
                {t("zoneCheck", { city: chosenFor })}
              </span>
            )}
          </FormMessage>
        </FormItem>
      )}
    />
  );
}

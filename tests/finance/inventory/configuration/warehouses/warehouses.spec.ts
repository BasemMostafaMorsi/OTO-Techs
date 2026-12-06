import { test, expect, Page } from "../../../../helpers/test";
import { login } from "../../../../helpers/auth";

const route = "/en/finance/inventory/configuration/warehouses";
const api = "/api/v1.0/inventory/warehouses";
const rows = (p: Page) =>
  p.locator("tbody tr").filter({ has: p.getByRole("checkbox") });
const ids = (data: any[]) => data.map((r) => r.id).sort((a, b) => a - b);
function response(p: Page) {
  return p
    .waitForResponse(
      (r) =>
        r.request().method() === "GET" && new URL(r.url()).pathname === api,
      { timeout: 60000 },
    )
    .then(async (r) => {
      expect(r.ok()).toBeTruthy();
      const data = (await r.json()).data;
      const url = new URL(r.url());
      const headers = Object.fromEntries(Object.entries(await r.request().allHeaders())
        .filter(([name]) => !name.startsWith(':') && name !== 'content-length'));
      for (let current = data.meta.current_page + 1; current <= data.meta.last_page; current++) {
        url.searchParams.set('page', String(current));
        const nextResponse = await p.request.get(url.toString(), { headers });
        expect(nextResponse.ok()).toBeTruthy();
        const next = (await nextResponse.json()).data;
        expect(next.meta.current_page).toBe(current);
        expect(next.meta.total, 'Source total must remain stable during collection').toBe(data.meta.total);
        data.collection.push(...next.collection);
      }
      expect(data.collection).toHaveLength(data.meta.total);
      expect(new Set(data.collection.map((item: any) => item.id)).size).toBe(data.meta.total);
      return data;
    });
}
async function open(p: Page) {
  await p.goto("about:blank");
  const pending = response(p);
  const [data] = await Promise.all([
    pending,
    p.goto(route, { waitUntil: "domcontentloaded", timeout: 60000 }),
  ]);
  await match(p, data);
  return data.collection;
}
async function match(p: Page, data: any) {
  for (let attempt = 0; await rows(p).count() < data.meta.total && attempt < data.meta.last_page; attempt++) {
    const previous = await rows(p).count();
    await p.getByRole('table').evaluate(table => {
      let container = table.parentElement;
      while (container && container.scrollHeight <= container.clientHeight) container = container.parentElement;
      const scroll = container || document.scrollingElement;
      if (scroll) scroll.scrollTop = scroll.scrollHeight;
    });
    await expect.poll(() => rows(p).count()).toBeGreaterThan(previous);
  }
  await expect(rows(p)).toHaveCount(data.meta.total);
  for (const item of data.collection) {
    const row = rows(p).filter({
      has: p.getByText("#" + item.id, { exact: true }),
    });
    await expect(row.getByRole("cell").nth(1)).toContainText(item.name);
    await expect(row.getByRole("cell").nth(2)).toHaveText(
      item.country.locale_country_translates.name,
    );
    await expect(row.getByRole("cell").nth(3)).toHaveText(
      item.city.locale_city_translates.name,
    );
    await expect(row.getByRole("cell").nth(4)).toHaveText(
      item.area.locale_area_translates.name,
    );
    await expect(row.getByRole("checkbox").nth(1)).toBeChecked({
      checked: Boolean(item.status),
    });
  }
}
async function choose(p: Page, label: string | RegExp, value: string) {
  await p
    .getByRole("combobox", { name: label, exact: typeof label === "string" })
    .click();
  await p
    .getByRole("option")
    .filter({ hasText: value === "Inactive" ? /^In\s*Active$/i : value })
    .first()
    .click();
  await p.keyboard.press("Escape");
}
async function search(p: Page, text: string) {
  const pending = response(p);
  await p.getByPlaceholder("Search", { exact: true }).fill(text);
  const data = await pending;
  await match(p, data);
  return data.collection;
}
test.beforeEach(async ({ page }) => {
  test.setTimeout(120000);
  await login(page);
});
test.afterEach(async ({ page }, info) => {
  const screenshot = await page.screenshot({ fullPage: true });
  await info.attach("warehouses-screen", {
    body: screenshot,
    contentType: "image/png",
  });
});

test("list fields status and record count match source", async ({
  page,
}, info) => {
  const baseline = await open(page);
  await info.attach("warehouse-baseline", {
    body: JSON.stringify(baseline),
    contentType: "application/json",
  });
});
test("name search no-match and clear restore records", async ({ page }) => {
  const baseline = await open(page);
  expect(baseline.length).toBeGreaterThan(0);
  const found = await search(page, baseline[0].name);
  expect(ids(found)).toEqual(
    ids(baseline.filter((r: any) => r.name.includes(baseline[0].name))),
  );
  expect(await search(page, "NO-WH-" + Date.now())).toHaveLength(0);
  expect(ids(await search(page, ""))).toEqual(ids(baseline));
});
for (const status of ["Active", "Inactive"])
  test("status " + status + " and Reset", async ({ page }, info) => {
    const baseline = await open(page);
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await choose(page, "Status", status);
    const pending = response(page);
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    const data = await pending;
    await match(page, data);
    await info.attach("filtered-source", {
      body: JSON.stringify(data),
      contentType: "application/json",
    });
    expect
      .soft(ids(data.collection))
      .toEqual(
        ids(
          baseline.filter(
            (r: any) => Boolean(r.status) === (status === "Active"),
          ),
        ),
      );
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    const reset = response(page);
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    const restored = await reset;
    await match(page, restored);
    expect(ids(restored.collection)).toEqual(ids(baseline));
  });
for (const depth of [1, 2, 3])
  test(
    "address filter depth " + depth + " matches source",
    async ({ page }, info) => {
      const baseline = await open(page);
      const first = baseline[0];
      await page.getByRole("button", { name: "Filter", exact: true }).click();
      // Depths 1-2 verify the filter against the stored address of the first
      // warehouse (the hard-coded Egypt/Cairo ids 1/1/2 no longer match the
      // live address data: Egypt is country 2, and the only warehouse is in
      // Saudi Arabia). Depth 3 keeps the Egypt/Cairo/Al Azbakeyah path,
      // which is blocked by the unfiltered city dropdown (BUG 2).
      // NOTE: the filter panel's "Area" combobox lists REGIONS (the
      // warehouse's stored `city` field, e.g. "Cairo" / "Riyadh Region"),
      // while "City" lists AREAS (the stored `area` field, e.g.
      // "Al Azbakeyah"). So depth 2 must pick the city/region name in
      // the Area combobox — picking the area name finds no option
      // (seen 2026-12-06 once WH-E2E warehouses made baseline[0] an
      // Egypt record whose area "Al Azbakeyah" is not a region).
      const countryLabel =
        depth < 3 && first?.country?.locale_country_translates?.name
          ? first.country.locale_country_translates.name
          : "Egypt";
      const areaLabel =
        depth < 3 && first?.city?.locale_city_translates?.name
          ? first.city.locale_city_translates.name
          : "Cairo";
      await choose(page, "Country", countryLabel);
      if (depth >= 2) await choose(page, "Area", areaLabel);
      if (depth >= 3) await choose(page, "City", "Al Azbakeyah");
      const pending = response(page);
      await page.getByRole("button", { name: "Submit", exact: true }).click();
      const data = await pending;
      await match(page, data);
      await info.attach("address-filter-source", {
        body: JSON.stringify({ baseline, filtered: data }),
        contentType: "application/json",
      });
      // Depth 3 keeps the Egypt/Cairo/Al Azbakeyah path. The filter panel
      // sends country_id=2 (Egypt), city_id=14 (Cairo — the "Area" pick)
      // and area_id=149 (Al Azbakeyah — the "City" pick); the stored
      // warehouse fields carry those same ids (probe 2026-12-06:
      // WH-E2E ids 4/5 match country 2 / city 14 / area 149, and the
      // filter returns exactly them). The old 1/1/2 expectation was
      // stale (Saudi/Riyadh ids) and expected [] even for a correct
      // filter result.
      const wantCountry = depth < 3 && first ? first.country_id : 2;
      const wantCity = depth < 3 && first ? first.city_id : 14;
      const wantArea = depth < 3 && first ? first.area_id : 149;
      expect(ids(data.collection)).toEqual(
        ids(
          baseline.filter(
            (r: any) =>
              r.country_id === wantCountry &&
              (depth < 2 || r.city_id === wantCity) &&
              (depth < 3 || r.area_id === wantArea),
          ),
        ),
      );
    },
  );
test("warehouse keeper filter matches source", async ({ page }, info) => {
  const baseline = await open(page);
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await choose(page, "Warehouse keeper", "new emp");
  const pending = response(page);
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  const data = await pending;
  await match(page, data);
  await info.attach("keeper-filter", {
    body: JSON.stringify(data),
    contentType: "application/json",
  });
  expect(ids(data.collection)).toEqual(
    ids(
      baseline.filter((r: any) =>
        r.warehouse_keepers.some((k: any) => k.name === "new emp"),
      ),
    ),
  );
});
test("cancel filter preserves list", async ({ page }) => {
  const baseline = await open(page);
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await choose(page, "Status", "Inactive");
  await page.getByRole("button", { name: "close", exact: true }).click();
  await expect(rows(page)).toHaveCount(baseline.length);
});
test("blank create validates required fields", async ({ page }) => {
  await page.goto(route + "/create");
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  for (const text of [
    "Warehouse keepers field is required",
    "Country is required",
    "Area is required",
    "City is required",
    "Address is required",
  ])
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  await expect(page.getByText("Name is required", { exact: true })).toHaveCount(
    2,
  );
  await expect(page).toHaveURL(new RegExp("/warehouses/create$"));
});
test("changing country clears dependent area and city", async ({ page }) => {
  await page.goto(route + "/create");
  await expect(page.getByRole("combobox", { name: /^Area/ })).toBeDisabled();
  await expect(page.getByRole("combobox", { name: /^City/ })).toBeDisabled();
  await choose(page, /^Country/, "Egypt");
  await choose(page, /^Area/, "Cairo");
  // City options render the Latin name now (2026-12-06: "Al Azbakeyah#149";
  // the Arabic "الازبكية" pick from Dec 1 no longer matches the visible
  // label — same Latin rendering as the filter panel / depth-3 test).
  await choose(page, /^City/, "Al Azbakeyah");
  await choose(page, /^Country/, "Saudi Arabia");
  await expect(page.getByRole("combobox", { name: /^Area/ })).toHaveValue("");
  await expect(page.getByRole("combobox", { name: /^City/ })).toHaveValue("");
  await expect(page.getByRole("combobox", { name: /^City/ })).toBeDisabled();
});
test("owned warehouse creation persists all entered fields", async ({
  page,
}, info) => {
  const name = "WH-E2E-" + Date.now();
  await page.goto(route + "/create");
  await page.getByRole("textbox", { name: "Name *", exact: true }).fill(name);
  await choose(page, /^Warehouse Keepers/, "new emp");
  await choose(page, /^Country/, "Egypt");
  await choose(page, /^Area/, "Cairo");
  // City options render the Latin name now (see the note in the
  // changing-country test above).
  await choose(page, /^City/, "Al Azbakeyah");
  await page
    .getByRole("textbox", { name: "Short number *", exact: true })
    .fill(String(Date.now()).slice(-8));
  await page
    .getByRole("textbox", { name: "Address *", exact: true })
    .fill("Automation test warehouse");
  await page
    .getByRole("textbox", { name: "Landmark", exact: true })
    .fill("E2E landmark");
  await expect(
    page.getByRole("checkbox", { name: "Set As Main Warehouse", exact: true }),
  ).not.toBeChecked();
  const saved = page
    .waitForResponse(
      (r) =>
        r.request().method() === "POST" && new URL(r.url()).pathname === api,
    )
    .then(async (r) => ({ status: r.status(), body: await r.json() }));
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  const result = await saved;
  await info.attach("created-warehouse", {
    body: JSON.stringify({ name, ...result }),
    contentType: "application/json",
  });
  expect(result.status).toBeLessThan(300);
  await open(page);
  const found = await search(page, name);
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({
    name,
    address: "Automation test warehouse",
    landmark: "E2E landmark",
    country_id: 2,
    city_id: 14,
    area_id: 149,
    is_main: false,
  });
  expect(
    found[0].warehouse_keepers.some((k: any) => k.name === "new emp"),
  ).toBe(true);
});

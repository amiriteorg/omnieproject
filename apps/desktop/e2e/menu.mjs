/** Presses `item` in a ⋯ menu: the page's own ("Mere"), or the one named `of` ("Mere om Type A"). */
export async function fromMenu(pg, item, of = "Mere") {
  await pg.getByRole("button", { name: of, exact: true }).click();
  await pg.getByRole("menuitem", { name: item }).click();
}

/** The demo seen as another of its people (`demo` is management, `demo-ole` finance, `demo-line` a project manager, `demo-mette`
 * sales, `demo-fitter`, `demo-rikke` an auditor, `demo-anna` an administrator, `demo-ivan` an integration administrator). */
export async function seeAs(pg, person) {
  await pg.locator(".demo-as").selectOption(person);
  if (person === "demo-fitter") await pg.locator(".fitter-app").waitFor({ timeout: 15_000 });
  else await pg.locator(".app").waitFor({ timeout: 15_000 });
}

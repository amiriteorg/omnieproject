/** Presses `item` in a ⋯ menu: the page's own ("Mere"), or the one named `of` ("Mere om Type A"). */
export async function fromMenu(pg, item, of = "Mere") {
  await pg.getByRole("button", { name: of, exact: true }).click();
  await pg.getByRole("menuitem", { name: item }).click();
}

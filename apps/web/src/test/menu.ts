import { fireEvent, screen, within } from '@testing-library/react'

/**
 * Opens the row or card menu named `menu` and presses its item `item` (Carbon OverflowMenu).
 * jsdom does no layout, so Carbon keeps the floating menu at `visibility: hidden`: its items are found with `hidden`.
 */
export async function pickMenuItem(menu: string, item: string, scope: HTMLElement = document.body): Promise<void> {
  fireEvent.click(within(scope).getByRole('button', { name: menu }))
  // Hidden content gives no accessible name either, so the item is matched by its text.
  const items = await screen.findAllByRole('menuitem', { hidden: true })
  const match = items.find((node) => node.textContent === item)
  if (!match) throw new Error(`No menu item "${item}" in ${JSON.stringify(items.map((node) => node.textContent))}`)
  fireEvent.click(match)
}

/** The items of the menu named `menu`, opened (their visible text). */
export async function menuItems(menu: string, scope: HTMLElement = document.body): Promise<string[]> {
  fireEvent.click(within(scope).getByRole('button', { name: menu }))
  const items = await screen.findAllByRole('menuitem', { hidden: true })
  return items.map((node) => node.textContent ?? '')
}

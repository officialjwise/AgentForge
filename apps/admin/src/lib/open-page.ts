/** Leaves the console for another page. Its own module, so a test can see where it would go. */
export function openPage(address: string): void {
  window.location.assign(address);
}

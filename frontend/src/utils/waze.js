// Deep link that opens Waze (app if installed, else web) with navigation to a place name or address.
export function wazeNavigateUrl(place) {
  const q = typeof place === 'string' ? place.trim() : '';
  if (!q) return '';
  return `https://waze.com/ul?q=${encodeURIComponent(q)}&navigate=yes`;
}

export const loginDesigns = [
  { id: 'studio', label: 'Studio' },
  { id: 'folio', label: 'Folio' },
  { id: 'postmark', label: 'Postmark' },
  { id: 'ledger', label: 'Ledger' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'horizon', label: 'Horizon' },
  { id: 'relay', label: 'Relay' },
  { id: 'window', label: 'Window' },
  { id: 'index', label: 'Index' },
  { id: 'console', label: 'Console' }
];

export function resolveLoginDesign(id) {
  return loginDesigns.find(design => design.id === id)?.id || loginDesigns[0].id;
}

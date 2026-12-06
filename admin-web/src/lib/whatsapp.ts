/** wa.me deep link: opens WhatsApp (app or web) with a prepared message to a +92 number. */
export function waLink(phone: string | null | undefined, text: string): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^0-9]/g, '');
  if (!/^923\d{9}$/.test(digits)) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function telLink(phone: string | null | undefined): string | null {
  return phone ? `tel:${phone}` : null;
}

export function normalizePhoneInput(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  return digits.slice(0, 10);
}

export function isValidPhoneNumber(value, { required = true } = {}) {
  const digits = String(value || '').replace(/\D/g, '');
  const tenDigits = digits.length === 10 || (digits.length === 12 && digits.startsWith('91'));
  return tenDigits || (!required && digits.length === 0);
}

export const PHONE_NUMBER_ERROR = 'Enter a valid 10-digit phone number.';

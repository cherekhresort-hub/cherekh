/** Basic but strict email validation for form submissions. */
export const isValidEmail = (email: string): boolean => {
  const normalized = email.trim().toLowerCase()
  if (!normalized || normalized.length > 254) return false
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized)
}

export const normalizeEmail = (email: string): string => email.trim().toLowerCase()

/** Phone-first guests: accept BD mobiles and general international numbers. */
export const isValidPhone = (phone: string): boolean => {
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 10 || digits.length > 15) return false
  // Local BD mobile: 01XXXXXXXXX (11 digits)
  if (digits.length === 11 && digits.startsWith('01')) return true
  // International with country code (e.g. 8801XXXXXXXXX)
  if (digits.length >= 12 && digits.length <= 15) return true
  // Other 10–11 digit national numbers
  return digits.length >= 10 && digits.length <= 11
}

export const CRM_COLORS = {
  primary: '#20a8d8',
  primaryStrong: '#087ca1',
  success: '#4dbd74',
  info: '#63c2de',
  warning: '#ffc107',
  danger: '#f86c6b',
  secondary: '#c8ced3',
  muted: '#526780',
  text: '#172b4d',
} as const;

export const REPORT_SERIES_COLORS = [
  CRM_COLORS.primaryStrong,
  CRM_COLORS.info,
  CRM_COLORS.success,
  CRM_COLORS.warning,
  CRM_COLORS.danger,
] as const;

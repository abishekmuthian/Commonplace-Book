type UserAgentData = { brands: { brand: string }[]; mobile: boolean; platform: string };

/** True in Google Chrome on a computer. Safari, Firefox and every iOS browser lack userAgentData. */
export function isDesktopChrome() {
  const data = (navigator as Navigator & { userAgentData?: UserAgentData }).userAgentData;
  // Android tablets report mobile: false, so the platform is checked too. HeadlessChrome is Chrome under test.
  return !!data && !data.mobile && data.platform !== "Android"
    && data.brands.some(({ brand }) => brand === "Google Chrome" || brand === "HeadlessChrome");
}

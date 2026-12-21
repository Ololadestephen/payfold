const portfolioPath = "#/portfolio";

export function isPortfolioRoute(hash: string) {
  return (
    hash === portfolioPath || /^#\/portfolio\/0x[0-9a-fA-F]{40}$/.test(hash)
  );
}

export function portfolioAddress(hash: string) {
  return hash.slice(portfolioPath.length + 1);
}

export function portfolioLink(address?: string) {
  return portfolioPath + (address ? "/" + address : "");
}

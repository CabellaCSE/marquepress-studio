export interface SampleVendorProduct {
  id: string;
  vendorName: string;
  stripTerms: string[];
  originalTitle: string;
  originalCopy: string;
  imageAssetPath: string;
  imageFilename: string;
  logoHint: string;
}

export const SAMPLE_VENDOR_PRODUCTS: SampleVendorProduct[] = [
  {
    id: 'sample-chair',
    vendorName: 'Vendor Co Wholesale',
    stripTerms: ['Vendor Co', 'VC-8842', 'VendorCo.com'],
    originalTitle: 'Vendor Co Model VC-8842 Sculpted Walnut Lounge Chair',
    originalCopy: `Distributed exclusively by Vendor Co Wholesale (SKU: VC-8842).

Frame: Kiln-dried solid American black walnut with hand-rubbed matte oil finish and sculpted mortise-and-tenon armrests.
Upholstery: High-resilience foam seat and backrest upholstered in heavy-weight ivory Belgian bouclé (45,000 Martindale rubs).
Dimensions: 30.5" W x 32.0" D x 31.5" H; Seat height 16.5"; Arm height 23.8".
Weight: 42 lbs. Ships fully assembled in protective crate from Vendor Co warehouse.
Commercial grade construction suitable for boutique hospitality lobbies, executive suites, and residential living rooms. Contact VendorCo.com wholesale desk for bulk pallet pricing.`,
    imageAssetPath: '/src/assets/images/sample_vendor_chair_1795194162469.jpg',
    imageFilename: 'sculpted-walnut-lounge-chair.jpg',
    logoHint: 'Remove the dark gray "VENDOR CO" rectangular watermark badge in the top-right corner.',
  },
  {
    id: 'sample-lamp',
    vendorName: 'Atelier Supply Trade',
    stripTerms: ['Atelier Supply', 'AS-410-BR', 'AtelierSupplyTrade.com'],
    originalTitle: 'Atelier Supply AS-410-BR Alabaster Dome & Brushed Brass Table Lamp',
    originalCopy: `Atelier Supply Trade Catalog Item #AS-410-BR.

Shade: Hand-turned Spanish alabaster dome displaying natural warm mineral veining that diffuses a soft 2700K ambient glow.
Base: Solid machined brass cylinder with satin brushed architectural finish and braided black fabric cord with inline dimmer switch.
Electrical: Integrated 8W warm-white LED (dimmable, 650 lumens, UL listed 120V).
Dimensions: 10.2" Diameter x 15.8" Overall Height; Base Diameter 4.5".
Stocked by Atelier Supply Trade for authorized dealers. Visit AtelierSupplyTrade.com for dealer net sheets.`,
    imageAssetPath: '/src/assets/images/sample_vendor_lamp_1795194162771.jpg',
    imageFilename: 'alabaster-brass-table-lamp.jpg',
    logoHint: 'Remove the faint "ATELIER SUPPLY" emblem watermark in the bottom-right corner.',
  },
];

export async function loadLocalAssetAsDataUrl(assetPath: string): Promise<string> {
  const resp = await fetch(assetPath);
  if (!resp.ok) {
    throw new Error('Could not load sample product photo.');
  }
  const blob = await resp.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode sample photo.'));
    reader.readAsDataURL(blob);
  });
}

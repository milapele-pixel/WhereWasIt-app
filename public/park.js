// Edit this file to switch venues. Coordinates are latitude, longitude.
export const parkName = "Disneyland Paris";
export const parkTimeZone = "Europe/Paris";
export const officialMap =
  "https://www.disneylandparis.com/en-int/entertainment/map#/ot-group-id-C0002,ot-group-id-C0003,ot-group-id-C0004/";
export const center = [48.8728, 2.7761];
export const zoom = 16;

// Landmark locations from © OpenStreetMap contributors (ODbL).
export const landmarks = [
  { name: "Sleeping Beauty Castle", lat: 48.873161, lng: 2.776088 },
  { name: "Le Carrousel de Lancelot", lat: 48.873739, lng: 2.775372 },
  { name: "Café Hyperion", lat: 48.874117, lng: 2.777826 },
  { name: "Phantom Manor", lat: 48.870548, lng: 2.777061 },
  { name: "Big Thunder Mountain", lat: 48.871274, lng: 2.774517 },
  { name: "It’s a Small World", lat: 48.874853, lng: 2.776071 },
];
export const places = landmarks.map(({ name }) => name);

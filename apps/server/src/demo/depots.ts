// Where a demo fleet is based. Kept apart from fleet.ts, which opens the database on import, so
// the road generator can read the rings without one.

export interface Depot {
  city: string;
  /// The yard first, then the corners of the round a unit based here drives. The streets between
  /// them come from `pnpm gen:roads`, which routes this ring over the road network.
  ring: [lat: number, lon: number][];
}

export const DEPOTS: Depot[] = [
  {
    city: 'Warszawa',
    ring: [
      [52.2297, 21.0122],
      [52.2615, 20.9834],
      [52.2881, 21.0421],
      [52.2432, 21.1065],
      [52.1905, 21.0486],
    ],
  },
  {
    city: 'Kraków',
    ring: [
      [50.0647, 19.945],
      [50.0894, 19.9021],
      [50.1042, 19.9763],
      [50.0564, 20.0255],
      [50.0251, 19.9568],
    ],
  },
  {
    city: 'Gdańsk',
    ring: [
      [54.352, 18.6466],
      [54.3886, 18.5802],
      [54.4042, 18.6671],
      [54.3621, 18.7284],
      [54.3178, 18.6102],
    ],
  },
  {
    city: 'Wrocław',
    ring: [
      [51.1079, 17.0385],
      [51.1348, 16.9842],
      [51.1502, 17.0691],
      [51.0961, 17.1174],
      [51.0732, 17.0051],
    ],
  },
  {
    city: 'Poznań',
    ring: [
      [52.4064, 16.9252],
      [52.4381, 16.8731],
      [52.4502, 16.9604],
      [52.3927, 17.0011],
      [52.3701, 16.8905],
    ],
  },
];

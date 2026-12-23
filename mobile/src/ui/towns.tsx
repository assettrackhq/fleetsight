// The credit GeoNames' licence asks for where its towns are shown: an address no geocoder has named
// reads as the town it is near.
import { Linking } from 'react-native';
import { Txt } from './base';

const SOURCE = 'https://www.geonames.org';
const LICENCE = 'https://creativecommons.org/licenses/by/4.0/';

export function TownsCredit() {
  return (
    <Txt face="caption" tone="muted" align="center">
      <Txt face="caption" tone="muted" onPress={() => void Linking.openURL(SOURCE)}>
        Place names by GeoNames
      </Txt>
      {' · '}
      <Txt face="caption" tone="muted" onPress={() => void Linking.openURL(LICENCE)}>
        CC BY 4.0
      </Txt>
    </Txt>
  );
}

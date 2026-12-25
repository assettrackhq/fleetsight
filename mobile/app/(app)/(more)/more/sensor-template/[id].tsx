// One sensor template, read-only, named from the install's template list.
import { useLocalSearchParams } from 'expo-router';
import { SensorTemplateDetail } from '@/provenance/SensorTemplateDetail';

export default function SensorTemplateScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <SensorTemplateDetail id={id} />;
}

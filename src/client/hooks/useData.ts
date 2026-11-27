import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import type { GeoPoint } from '../../engine/types.ts';
import { privatePoint } from '../lib/api.ts';

const MIN = 60_000;

export function useSpaceWeather() {
  return useQuery({
    queryKey: ['space-weather'],
    queryFn: ({ signal }) => api.spaceWeather(signal),
    refetchInterval: MIN,
    staleTime: 45_000,
  });
}

export function useOvation() {
  return useQuery({
    queryKey: ['ovation'],
    queryFn: ({ signal }) => api.ovation(signal),
    refetchInterval: 2 * MIN,
    staleTime: 90_000,
  });
}

export function useWeather(p: GeoPoint | null) {
  const q = p ? privatePoint(p) : null;
  return useQuery({
    queryKey: ['weather', q?.lat, q?.lon],
    queryFn: ({ signal }) => api.weather(q!, signal),
    enabled: !!q,
    refetchInterval: 15 * MIN,
    staleTime: 10 * MIN,
  });
}

export function useCloudGrid(enabled = true) {
  return useQuery({
    queryKey: ['cloud-grid', 'fi'],
    queryFn: ({ signal }) => api.cloudGrid('fi', signal),
    enabled,
    refetchInterval: 30 * MIN,
    staleTime: 20 * MIN,
  });
}

export function useReports(enabled = true) {
  return useQuery({
    queryKey: ['reports'],
    queryFn: ({ signal }) => api.reports(signal),
    enabled,
    refetchInterval: 5 * MIN,
    staleTime: 2 * MIN,
  });
}

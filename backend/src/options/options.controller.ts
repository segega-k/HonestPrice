import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CONTRACT_VERSION, LAYOUT_ROOMS, type Option, type OptionsResponse } from '../../../shared/contract';
import { LABELS } from './labels';

const toOptions = <T extends string>(labels: Record<T, string>): Option<T>[] =>
  (Object.entries(labels) as [T, string][]).map(([value, label]) => ({ value, label }));

@ApiTags('options')
@Controller('options')
export class OptionsController {
  @Get()
  get(): OptionsResponse {
    return {
      contract_version: CONTRACT_VERSION,
      property_types: toOptions(LABELS.property_types),
      layouts: toOptions(LABELS.layouts),
      layout_rooms: LAYOUT_ROOMS,
      building_types: toOptions(LABELS.building_types),
      renovations: toOptions(LABELS.renovations),
      furnishings: toOptions(LABELS.furnishings),
      bathroom_types: toOptions(LABELS.bathroom_types),
      balcony_types: toOptions(LABELS.balcony_types),
      currencies: toOptions(LABELS.currencies),
      districts: toOptions(LABELS.districts),
    };
  }
}

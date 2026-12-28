import type { Provider } from '@angular/core';
import { SketchesFacade } from '@/modules/bots/application/facades/sketches.facade';
import { TagsFacade } from '@/modules/bots/application/facades/tags.facade';
import { SketchesUseCase } from '@/modules/bots/application/use-cases/sketches.use-case';
import { SketchesPort } from '@/modules/bots/core/ports/sketches.port';
import { SketchesGatewayAdapter } from '@/modules/bots/infrastructure/adapters/sketches-gateway.adapter';

export function sketchesProviders(): Provider[] {
  return [
    SketchesUseCase,
    SketchesFacade,
    TagsFacade,
    { provide: SketchesPort, useClass: SketchesGatewayAdapter },
  ];
}

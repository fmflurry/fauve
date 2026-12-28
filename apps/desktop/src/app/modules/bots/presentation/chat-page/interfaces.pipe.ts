import { Pipe, type PipeTransform } from '@angular/core';
import {
  splitInterfaces,
  uiImageNames,
  youtubeVideos,
  type MessageAttachment,
  type MessageSegment,
  type YoutubeVideo,
} from '@fauve/shared';

@Pipe({ name: 'interfaces' })
export class InterfacesPipe implements PipeTransform {
  transform(text: string): MessageSegment[] {
    return splitInterfaces(text);
  }
}

@Pipe({ name: 'youtubeLinks' })
export class YoutubeLinksPipe implements PipeTransform {
  transform(text: string): YoutubeVideo[] {
    return youtubeVideos(
      splitInterfaces(text)
        .flatMap((segment) => (segment.kind === 'markdown' ? [segment.text] : []))
        .join('\n'),
    );
  }
}

@Pipe({ name: 'listedAttachments' })
export class ListedAttachmentsPipe implements PipeTransform {
  transform(files: readonly MessageAttachment[], text: string): readonly MessageAttachment[] {
    const drawn = new Set(
      splitInterfaces(text).flatMap((segment) =>
        segment.kind === 'ui' && segment.spec !== null
          ? uiImageNames(segment.spec).flatMap((name) => [name, name.split('/').pop() ?? name])
          : [],
      ),
    );
    return drawn.size === 0
      ? files
      : files.filter((file) => !(file.kind === 'image' && drawn.has(file.name)));
  }
}

import { Image } from 'react-native';
import guepard from '../../desktop/public/fauves/guepard.webp';
import lynx from '../../desktop/public/fauves/lynx.webp';
import panthere from '../../desktop/public/fauves/panthere.webp';
import tigre from '../../desktop/public/fauves/tigre.webp';
import lion from '../../desktop/public/fauves/lion.webp';
import once from '../../desktop/public/fauves/once.webp';
import caracal from '../../desktop/public/fauves/caracal.webp';
import fatChaton from '../../desktop/public/fauves/fat-chaton.webp';
import puma from '../../desktop/public/fauves/puma.webp';
import Svg, { Circle, Ellipse, G, Path, Polygon, Rect } from 'react-native-svg';
import {
  mascotAppearance,
  felinePortrait,
  mascotBodies,
  mascotParts,
  mossTuft,
  paintSprout,
  type BotAppearance,
  type SproutPart,
} from '@fauve/shared';

const portraits = {
  guepard,
  lynx,
  panthere,
  tigre,
  lion,
  once,
  caracal,
  puma,
  'fat-chaton': fatChaton,
};

type GolemAvatarProps = {
  botId: string;
  appearance: BotAppearance | null;
  size?: number;
};

function SproutShape({ part, moss }: { part: SproutPart<string>; moss: string }) {
  switch (part.kind) {
    case 'stem':
      return <Path d={part.d} fill="none" stroke={moss} strokeWidth={1.3} strokeLinecap="round" />;
    case 'path':
      return <Path d={part.d} fill={part.fill} />;
    case 'circle':
      return <Circle cx={part.cx} cy={part.cy} r={part.r} fill={part.fill} />;
    case 'ellipse':
      return (
        <Ellipse
          cx={part.cx}
          cy={part.cy}
          rx={part.rx}
          ry={part.ry}
          fill={part.fill}
          transform={`rotate(${part.rotate} ${part.cx} ${part.cy})`}
        />
      );
    case 'rect':
      return (
        <Rect
          x={part.x}
          y={part.y}
          width={part.width}
          height={part.height}
          rx={part.rx}
          fill={part.fill}
        />
      );
    case 'polygon':
      return <Polygon points={part.points} fill={part.fill} opacity={part.opacity} />;
  }
}

export function GolemAvatar({ botId, appearance, size = 40 }: GolemAvatarProps) {
  const look = mascotAppearance(botId, appearance);
  const layers = felinePortrait(look);
  if (layers) {
    return (
      <Svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        testID="feline-custom"
      >
        {layers.map(({ d, fill, opacity, transform }, index) => (
          <Path
            key={index}
            d={d}
            fill={fill}
            opacity={opacity}
            transform={transform || undefined}
          />
        ))}
      </Svg>
    );
  }
  if (look.species) {
    return (
      <Image
        source={portraits[look.species]}
        style={{ width: size, height: size }}
        resizeMode="contain"
        accessible={false}
        testID="feline"
      />
    );
  }
  const body = mascotBodies[look.shape];
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <G fill={look.color} stroke={look.face} strokeLinejoin="round" strokeWidth={1.5}>
        <Path d={mascotParts.chassis} fill={look.face} />
        <Path d={mascotParts.boots} />
        <Path d={mascotParts.plate} />
        <Path d={mascotParts.shade} fill="black" opacity={0.22} stroke="none" />
        <Path d={mascotParts.vents} fill={look.face} stroke="none" />
        {['left', 'right'].map((side) => (
          <G key={side} transform={side === 'right' ? 'translate(64 0) scale(-1 1)' : undefined}>
            <Path d={mascotParts.arm} />
            <Path d={mascotParts.bevel} fill="white" opacity={0.3} stroke="none" />
            <Path d={mascotParts.cuff} fill={look.face} stroke="none" />
            <Circle cx={9.5} cy={43} r={2} fill={look.eyes} />
          </G>
        ))}
      </G>
      <Path d={mascotParts.mark} fill={look.eyes} stroke={look.face} strokeWidth={1.5} />
      <G strokeLinejoin="round">
        <Polygon
          testID="golem-body"
          points={body.path}
          fill={look.color}
          stroke={look.face}
          strokeWidth={2}
        />
        <Polygon
          points={body.path}
          fill="none"
          stroke="white"
          opacity={0.35}
          transform="translate(1.6 1.4) scale(.95 .93)"
        />
      </G>
      <G testID="golem-moss" fill={look.moss} transform={`translate(0 ${body.top - 11})`}>
        <Ellipse cx={mossTuft.cx} cy={mossTuft.cy} rx={mossTuft.rx} ry={mossTuft.ry} />
        {paintSprout(look).map((part, index) => (
          <SproutShape key={index} part={part} moss={look.moss} />
        ))}
      </G>
      <Path d={mascotParts.face} fill={look.face} />
      <Path d={mascotParts.glass} fill="white" opacity={0.12} />
      <G testID="golem-eyes" fill="none" stroke={look.eyes} strokeWidth={5} strokeLinecap="round">
        {mascotParts.eyes.map((eye) => (
          <Path key={eye} d={eye} />
        ))}
      </G>
    </Svg>
  );
}

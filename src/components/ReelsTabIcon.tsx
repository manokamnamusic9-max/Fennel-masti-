import React from 'react';
import Svg, { Rect, Line, Polygon } from 'react-native-svg';

export interface ReelsTabIconProps {
  size?: number;
  color?: string;
  style?: any;
}

/**
 * Instagram Reels clapperboard video icon matching IMG_20261118_003533_d7ac0137.png
 */
export const ReelsTabIcon: React.FC<ReelsTabIconProps> = ({
  size = 24,
  color = '#ffffff',
  style,
}) => {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={style}>
      {/* Outer rounded clapperboard frame */}
      <Rect
        x="2.5"
        y="2.5"
        width="19"
        height="19"
        rx="5.5"
        stroke={color}
        strokeWidth={2}
      />
      {/* Horizontal clapper slate divider */}
      <Line
        x1="2.5"
        y1="8.5"
        x2="21.5"
        y2="8.5"
        stroke={color}
        strokeWidth={2}
      />
      {/* Diagonal slate slashes slanting forward / matching Instagram clapperboard */}
      <Line
        x1="9.8"
        y1="2.5"
        x2="7.2"
        y2="8.5"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
      />
      <Line
        x1="16.8"
        y1="2.5"
        x2="14.2"
        y2="8.5"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
      />
      {/* Central play triangle */}
      <Polygon
        points="10,11.5 15.8,15 10,18.5"
        stroke={color}
        strokeWidth={1.9}
        strokeLinejoin="round"
        strokeLinecap="round"
        fill="none"
      />
    </Svg>
  );
};

export default ReelsTabIcon;

import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import type { PullPhase } from '../hooks/usePullToRefresh';

const SLOT_HEIGHT = 56;
const RING_SIZE = 34;
const STROKE_WIDTH = 2.2;
const RADIUS = (RING_SIZE - STROKE_WIDTH * 2) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const USE_NATIVE = Platform.OS !== 'web';

interface InstagramProfileRefreshHeaderProps {
  phase: PullPhase;
  progress?: number;
  backgroundColor?: string;
  slotHeight?: number;
}

export function InstagramRefreshHeader({
  phase,
  progress = 0,
  backgroundColor = 'transparent',
  slotHeight = SLOT_HEIGHT,
}: InstagramProfileRefreshHeaderProps) {
  const heightAnim = useRef(new Animated.Value(0)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;
  const spinLoopRef = useRef<any>(null);

  useEffect(() => {
    if (phase === 'idle') {
      Animated.parallel([
        Animated.timing(heightAnim, {
          toValue: 0,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: false,
        }),
        Animated.timing(opacityAnim, {
          toValue: 0,
          duration: 180,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE,
        }),
      ]).start();
    } else if (phase === 'pulling') {
      const clamped = Math.max(0, Math.min(1, progress));
      heightAnim.setValue(clamped * slotHeight);
      opacityAnim.setValue(Math.min(1, clamped * 1.4));
    } else {
      Animated.parallel([
        Animated.timing(heightAnim, {
          toValue: slotHeight,
          duration: 180,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: false,
        }),
        Animated.timing(opacityAnim, {
          toValue: 1,
          duration: 150,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE,
        }),
      ]).start();
    }
  }, [phase, progress, slotHeight, heightAnim, opacityAnim]);

  useEffect(() => {
    if (phase === 'refreshing' || phase === 'release') {
      spinAnim.setValue(0);
      spinLoopRef.current = Animated.loop(
        Animated.timing(spinAnim, {
          toValue: 1,
          duration: 780,
          easing: Easing.linear,
          useNativeDriver: USE_NATIVE,
        }),
      );
      spinLoopRef.current.start();
    } else {
      spinLoopRef.current?.stop?.();
      spinLoopRef.current = null;
    }
    return () => {
      spinLoopRef.current?.stop?.();
    };
  }, [phase, spinAnim]);

  const clampedProgress = Math.max(0, Math.min(1, progress));
  const arcFraction = phase === 'pulling' ? 0.12 + clampedProgress * 0.65 : 0.34;
  const dashLength = CIRCUMFERENCE * arcFraction;
  const dashOffset = CIRCUMFERENCE - dashLength;

  const rotate =
    phase === 'refreshing' || phase === 'release'
      ? spinAnim.interpolate({
          inputRange: [0, 1],
          outputRange: ['0deg', '360deg'],
        })
      : `${-90 + clampedProgress * 220}deg`;

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.slot, { height: heightAnim, backgroundColor }]}
    >
      <Animated.View
        style={[
          styles.inner,
          {
            opacity: opacityAnim,
            transform: [{ rotate }],
          },
        ]}
      >
        <View style={styles.ringWrap}>
          <Svg width={RING_SIZE} height={RING_SIZE}>
            <Circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RADIUS}
              stroke="rgba(255, 255, 255, 0.22)"
              strokeWidth={STROKE_WIDTH}
              fill="none"
            />
            <Circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RADIUS}
              stroke="#E6E6EA"
              strokeWidth={STROKE_WIDTH}
              strokeDasharray={`${dashLength} ${CIRCUMFERENCE}`}
              strokeDashoffset={phase === 'pulling' ? dashOffset * 0.15 : 0}
              strokeLinecap="round"
              fill="none"
            />
          </Svg>
        </View>
      </Animated.View>
    </Animated.View>
  );
}

export const InstagramProfileRefreshHeader = InstagramRefreshHeader;
export default InstagramRefreshHeader;

const styles = StyleSheet.create({
  slot: {
    width: '100%',
    backgroundColor: 'transparent',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inner: {
    width: RING_SIZE,
    height: RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringWrap: {
    width: RING_SIZE,
    height: RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

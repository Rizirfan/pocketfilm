import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { ClipPath, Defs, G, Line, Polygon, Rect } from 'react-native-svg';
import { useAppTheme } from '@/theme/ThemeProvider';

export type BrandLogoVariant = 'mark' | 'wordmark' | 'primary' | 'stacked';
export type BrandLogoTone = 'auto' | 'light' | 'dark' | 'monochrome';

interface BrandLogoProps {
  variant?: BrandLogoVariant;
  tone?: BrandLogoTone;
  size?: number;
  subtitle?: string;
}

const VIEWBOX = 100;
const CX = 50;
const CY = 50;
const HEX_R = 15.5;
const PLANE_SIZE = 56;
const PLANE_OFFSET = 14.5;
const PLANE_RADIUS = 13;

function buildHexPoints(): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const rad = ((-90 + i * 60) * Math.PI) / 180;
    pts.push(`${(CX + HEX_R * Math.cos(rad)).toFixed(2)},${(CY + HEX_R * Math.sin(rad)).toFixed(2)}`);
  }
  return pts.join(' ');
}

function buildBladePolygons(): Array<{ points: string; index: number }> {
  const blades: Array<{ points: string; index: number }> = [];
  for (let i = 0; i < 6; i++) {
    const a0 = ((-90 + i * 60) * Math.PI) / 180;
    const a1 = ((-90 + (i + 1) * 60) * Math.PI) / 180;
    const a2 = ((-90 + (i + 2) * 60) * Math.PI) / 180;

    const vx0 = Math.cos(a0);
    const vy0 = Math.sin(a0);
    const vx1 = Math.cos(a1);
    const vy1 = Math.sin(a1);
    const vx2 = Math.cos(a2);
    const vy2 = Math.sin(a2);

    const dx1 = vx1 - vx0;
    const dy1 = vy1 - vy0;
    const dx2 = vx2 - vx1;
    const dy2 = vy2 - vy1;

    const p0x = CX + HEX_R * vx0;
    const p0y = CY + HEX_R * vy0;
    const p1x = CX + HEX_R * vx1;
    const p1y = CY + HEX_R * vy1;
    const p2x = p1x + 45 * dx2;
    const p2y = p1y + 45 * dy2;
    const p3x = p0x + 45 * dx1;
    const p3y = p0y + 45 * dy1;

    blades.push({
      index: i,
      points: `${p0x.toFixed(2)},${p0y.toFixed(2)} ${p1x.toFixed(2)},${p1y.toFixed(2)} ${p2x.toFixed(2)},${p2y.toFixed(2)} ${p3x.toFixed(2)},${p3y.toFixed(2)}`,
    });
  }
  return blades;
}

function buildMonochromeLines() {
  const lines: Array<{ x1: number; y1: number; x2: number; y2: number; key: number }> = [];
  for (let i = 0; i < 6; i++) {
    const a0 = ((-90 + i * 60) * Math.PI) / 180;
    const a1 = ((-90 + (i + 1) * 60) * Math.PI) / 180;
    const vx0 = Math.cos(a0);
    const vy0 = Math.sin(a0);
    const dx = Math.cos(a1) - vx0;
    const dy = Math.sin(a1) - vy0;
    const len = Math.hypot(dx, dy);
    const x1 = CX + HEX_R * vx0;
    const y1 = CY + HEX_R * vy0;
    lines.push({
      key: i,
      x1,
      y1,
      x2: x1 + 25 * (dx / len),
      y2: y1 + 25 * (dy / len),
    });
  }
  return lines;
}

export function BrandMark({
  size = 40,
  tone = 'auto',
}: {
  size?: number;
  tone?: BrandLogoTone;
}) {
  const { theme } = useAppTheme();
  const resolvedTone = tone === 'auto' ? theme.mode : tone;
  const hexPoints = useMemo(() => buildHexPoints(), []);
  const blades = useMemo(() => buildBladePolygons(), []);
  const monoLines = useMemo(() => buildMonochromeLines(), []);
  const clipId = useMemo(
    () => `pg_inner_${resolvedTone}_${Math.round(size)}`,
    [resolvedTone, size]
  );

  if (resolvedTone === 'monochrome') {
    const fill = theme.mode === 'dark' ? '#FFFFFF' : '#111827';
    const cutout = theme.colors.background;
    return (
      <Svg width={size} height={size} viewBox={`0 0 ${VIEWBOX} ${VIEWBOX}`}>
        <Rect
          x={CX - PLANE_SIZE / 2}
          y={CY - PLANE_OFFSET - PLANE_SIZE / 2}
          width={PLANE_SIZE}
          height={PLANE_SIZE}
          rx={PLANE_RADIUS}
          fill={fill}
        />
        <Rect
          x={CX - PLANE_OFFSET - PLANE_SIZE / 2}
          y={CY - PLANE_SIZE / 2}
          width={PLANE_SIZE}
          height={PLANE_SIZE}
          rx={PLANE_RADIUS}
          fill={fill}
        />
        <Rect
          x={CX + PLANE_OFFSET - PLANE_SIZE / 2}
          y={CY - PLANE_SIZE / 2}
          width={PLANE_SIZE}
          height={PLANE_SIZE}
          rx={PLANE_RADIUS}
          fill={fill}
        />
        <Rect
          x={CX - PLANE_SIZE / 2}
          y={CY + PLANE_OFFSET - PLANE_SIZE / 2}
          width={PLANE_SIZE}
          height={PLANE_SIZE}
          rx={PLANE_RADIUS}
          fill={fill}
        />
        <Polygon points={hexPoints} fill={cutout} />
        {monoLines.map((l) => (
          <Line
            key={l.key}
            x1={l.x1}
            y1={l.y1}
            x2={l.x2}
            y2={l.y2}
            stroke={cutout}
            strokeWidth={2.4}
            strokeLinecap="round"
          />
        ))}
      </Svg>
    );
  }

  const isDark = resolvedTone === 'dark';
  const bladeColors = isDark
    ? ['#3B82F6', '#60A5FA', '#E2E8F0', '#CBD5E1', '#93C5FD', '#2563EB']
    : ['#3B82F6', '#2563EB', '#1E293B', '#0F172A', '#1E3A8A', '#1D4ED8'];

  const centerFill = isDark ? theme.colors.surface : '#FFFFFF';

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${VIEWBOX} ${VIEWBOX}`}>
      <Defs>
        <ClipPath id={clipId}>
          <Rect x={19.5} y={19.5} width={61} height={61} rx={14} />
        </ClipPath>
      </Defs>

      {/* Right plane */}
      <Rect
        x={CX + PLANE_OFFSET - PLANE_SIZE / 2}
        y={CY - PLANE_SIZE / 2}
        width={PLANE_SIZE}
        height={PLANE_SIZE}
        rx={PLANE_RADIUS}
        fill={isDark ? '#CBD5E1' : '#828E9E'}
        fillOpacity={0.9}
      />
      {/* Bottom plane */}
      <Rect
        x={CX - PLANE_SIZE / 2}
        y={CY + PLANE_OFFSET - PLANE_SIZE / 2}
        width={PLANE_SIZE}
        height={PLANE_SIZE}
        rx={PLANE_RADIUS}
        fill={isDark ? '#94A3B8' : '#526072'}
        fillOpacity={0.92}
      />
      {/* Left plane */}
      <Rect
        x={CX - PLANE_OFFSET - PLANE_SIZE / 2}
        y={CY - PLANE_SIZE / 2}
        width={PLANE_SIZE}
        height={PLANE_SIZE}
        rx={PLANE_RADIUS}
        fill="#2563EB"
        fillOpacity={0.92}
      />
      {/* Top plane */}
      <Rect
        x={CX - PLANE_SIZE / 2}
        y={CY - PLANE_OFFSET - PLANE_SIZE / 2}
        width={PLANE_SIZE}
        height={PLANE_SIZE}
        rx={PLANE_RADIUS}
        fill="#60A5FA"
        fillOpacity={0.9}
      />

      {/* 6 interlocking aperture blades */}
      <G clipPath={`url(#${clipId})`}>
        {blades.map((b) => (
          <Polygon
            key={b.index}
            points={b.points}
            fill={bladeColors[b.index]}
            fillOpacity={0.94}
          />
        ))}
      </G>

      {/* Central hexagonal aperture */}
      <Polygon points={hexPoints} fill={centerFill} />
    </Svg>
  );
}

export function BrandWordmark({
  fontSize = 20,
}: {
  fontSize?: number;
}) {
  const { theme } = useAppTheme();
  const accentBlue = theme.mode === 'dark' ? '#3B82F6' : '#1D63ED';

  return (
    <Text
      style={[
        styles.wordmark,
        { fontSize, lineHeight: Math.round(fontSize * 1.2) },
      ]}
      accessibilityRole="text"
      accessibilityLabel="PocketGallery"
    >
      <Text style={{ color: theme.colors.textPrimary }}>Pocket</Text>
      <Text style={{ color: accentBlue }}>Gallery</Text>
    </Text>
  );
}

export function BrandLogo({
  variant = 'primary',
  tone = 'auto',
  size = 38,
  subtitle,
}: BrandLogoProps) {
  const { theme } = useAppTheme();

  if (variant === 'mark') {
    return <BrandMark size={size} tone={tone} />;
  }

  if (variant === 'wordmark') {
    return <BrandWordmark fontSize={Math.round(size * 0.62)} />;
  }

  if (variant === 'stacked') {
    const tagline = subtitle ?? 'LIGHTWEIGHT • LOCAL • SECURE';
    return (
      <View style={styles.stacked}>
        <BrandMark size={size} tone={tone} />
        <View style={styles.stackedText}>
          <BrandWordmark fontSize={Math.round(size * 0.44)} />
          <Text
            style={[
              styles.stackedTagline,
              { color: theme.colors.textSecondary },
            ]}
          >
            {tagline}
          </Text>
        </View>
      </View>
    );
  }

  const label = subtitle ?? 'Local Photo & Video';
  return (
    <View style={styles.primaryRow}>
      <BrandMark size={size} tone={tone} />
      <View style={styles.primaryText}>
        <BrandWordmark fontSize={Math.round(size * 0.56)} />
        <Text
          style={[
            theme.typography.caption,
            { color: theme.colors.textSecondary, marginTop: 1 },
          ]}
        >
          {label}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wordmark: {
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  primaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  primaryText: {
    justifyContent: 'center',
  },
  stacked: {
    alignItems: 'center',
    gap: 10,
  },
  stackedText: {
    alignItems: 'center',
    gap: 4,
  },
  stackedTagline: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.4,
  },
});

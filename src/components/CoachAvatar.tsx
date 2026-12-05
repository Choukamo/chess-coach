interface CoachAvatarProps {
  size?: 'sm' | 'md' | 'lg';
}

export function CoachAvatar({ size = 'md' }: CoachAvatarProps) {
  const px = size === 'sm' ? 36 : size === 'lg' ? 54 : 44;

  return (
    <div
      aria-hidden="true"
      style={{
        width: px,
        height: px,
        borderRadius: '10px',
        background: 'linear-gradient(145deg, #8BC352 0%, #6D9D3F 100%)',
        boxShadow: '0 3px 0 #4E752B',
        display: 'grid',
        placeItems: 'center',
        flexShrink: 0,
      }}
    >
      <svg
        width={Math.round(px * 0.64)}
        height={Math.round(px * 0.64)}
        viewBox="0 0 32 32"
        fill="none"
      >
        {/* Clean chess knight silhouette */}
        <path
          d="M22.5 26H9.5V23.2C9.5 22.1 10.4 21.2 11.5 21.2H20.5C21.6 21.2 22.5 22.1 22.5 23.2V26Z"
          fill="#FFFFFF"
        />
        <path
          d="M11.6 20.2C11.9 16.8 14.3 15.1 15.2 13.7C14.1 13.6 12.1 14.4 10.6 14.8C9.7 15 8.8 14.4 8.6 13.5L8.2 11.7C8 10.9 8.4 10.1 9.1 9.7L12.7 7.6L13.1 5.4C13.2 4.8 13.9 4.5 14.4 4.9L16.3 6.3C19.8 6.8 22.4 9.7 22.4 14.1C22.4 16.4 21.6 18.6 20.6 20.2H11.6Z"
          fill="#FFFFFF"
        />
        <circle cx="12.2" cy="9.9" r="1.1" fill="#5D8735" />
      </svg>
    </div>
  );
}

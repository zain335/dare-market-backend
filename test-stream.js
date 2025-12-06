const { spawn } = require('child_process');

// Test streaming to Mux using FFmpeg
function testStreamToMux(muxStreamKey) {
    const rtmpUrl = `rtmp://live.mux.com/app/${muxStreamKey}`;
    
    console.log(`Streaming test pattern to: ${rtmpUrl}`);
    
    // Create a test pattern stream using FFmpeg
    const ffmpeg = spawn('ffmpeg', [
        '-f', 'lavfi',
        '-i', 'testsrc2=size=1280x720:rate=30',
        '-f', 'lavfi', 
        '-i', 'sine=frequency=1000:sample_rate=48000',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-maxrate', '2000k',
        '-bufsize', '4000k',
        '-g', '60',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-f', 'flv',
        rtmpUrl
    ]);

    ffmpeg.stdout.on('data', (data) => {
        console.log(`FFmpeg stdout: ${data}`);
    });

    ffmpeg.stderr.on('data', (data) => {
        console.log(`FFmpeg stderr: ${data}`);
    });

    ffmpeg.on('close', (code) => {
        console.log(`FFmpeg process exited with code ${code}`);
    });

    // Stop after 10 seconds
    setTimeout(() => {
        ffmpeg.kill();
        console.log('Test stream stopped');
    }, 10000);
}

// Get stream key from command line argument
const muxStreamKey = process.argv[2];
if (!muxStreamKey) {
    console.log('Usage: node test-stream.js <mux-stream-key>');
    console.log('Example: node test-stream.js c974ca04-fbbb-05df-2687-f6a1df76f2d6');
    process.exit(1);
}

testStreamToMux(muxStreamKey);

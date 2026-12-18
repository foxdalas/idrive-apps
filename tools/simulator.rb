# Build local lab inputs using the installed simulator's schema.
require 'yaml'
require 'fileutils'

source = ARGV[0] || '/Applications/CarPlay Simulator.app/Contents/Resources/VehicleConfigs/Configs'
out = 'build/simulator'
FileUtils.mkdir_p(out)

def load_profile(path)
  YAML.safe_load(File.read(path))
end

def cluster(profile)
  panels = profile.fetch('displayPanelsConfig').fetch('altDisplayPanels')
  streams = profile.fetch('videoStreamsConfig').fetch('altVideoStreams')
  raise 'Expected a single cluster' unless panels.length == 1 && streams.length == 1 &&
    panels.first.fetch('displayProperties').include?('showsInstruments')
  [panels.first, streams.first]
end

original = File.join(source, 'Standard Instrument Cluster.yaml')
[original, File.join(source, 'Widescreen Instrument Cluster.yaml')].each do |file|
  panel, video = cluster(load_profile(file))
  raise 'Unexpected instrument URI' unless video.fetch('initialURL') == 'maps:/car/instrumentcluster/map'
  raise 'Panel and stream differ' unless panel.fetch('pixelDimensions') == video.fetch('pixelDimensions')
  views = video.fetch('viewAreas').map { |v| v.fetch('viewArea').values_at('width','height').join('x') }
  puts "#{File.basename(file)}  #{views.join(', ')}"
end

# Vary one input at a time. Never modify the installed app or send a request.
variants = [
  ['Root', 'maps:/car/instrumentcluster', 40],
  ['Map', 'maps:/car/instrumentcluster/map', 40],
  ['Inset', 'maps:/car/instrumentcluster/map', 64]
]
variants.each do |name, uri, top|
  profile = load_profile(original)
  panel, video = cluster(profile)
  profile['name'] = "Dashboard #{name}"
  [panel, video].each do |obj|
    obj['pixelDimensions'] = {'width'=>1088, 'height'=>480}
  end
  view = {'originX'=>0, 'originY'=>0, 'width'=>1088, 'height'=>480}
  video['viewAreas'] = [{'viewArea'=>view, 'safeArea'=>view.merge('originY'=>top, 'height'=>480-top)}]
  video['initialURL'] = uri
  path = File.join(out, "Dashboard-#{name}.yaml")
  File.write(path, YAML.dump(profile))
  raise 'Profile round trip failed' unless load_profile(path) == profile
  puts "#{path}  #{uri}  top=#{top}"
end

# Keep the MGU pixel frame and a separate, zero-origin control. The latter
# removes the distinction between absolute and view-relative safe origins.
require 'json'
def bounds(x,y,w,h)
  {'originX'=>x, 'originY'=>y, 'width'=>w, 'height'=>h}
end

JSON.parse(File.read('tools/sim/layouts.json')).each do |name, layout|
  x,y,w,h = layout.fetch('view')
  a,b,c,d = layout.fetch('safe')
  fw,fh = layout.fetch('frame')
  raise "Invalid source rectangles for #{name}" unless [x,y,a-x,b-y].min >= 0 &&
    [w,h,c,d].min > 0 && x+w <= fw && y+h <= fh && a+c <= x+w && b+d <= y+h
  variants = {'Frame'=>[[fw,fh],bounds(x,y,w,h),bounds(a,b,c,d)]}
  if x != 0 || y != 0
    variants['View'] = [[w,h],bounds(0,0,w,h),bounds(a-x,b-y,c,d)]
  end
  variants.each do |kind,(size,view,safe)|
    profile = load_profile(original)
    panel, video = cluster(profile)
    profile['name'] = "Dashboard #{name} #{kind}"
    [panel, video].each do |item|
      item['pixelDimensions'] = {'width'=>size.first,'height'=>size.last}
    end
    video['viewAreas'] = [{'viewArea'=>view, 'safeArea'=>safe}]
    path = File.join(out, "Dashboard-#{name}-#{kind}.yaml")
    File.write(path, YAML.dump(profile))
    raise 'Profile round trip failed' unless load_profile(path) == profile
    puts path
  end
end

# Compare Apple's matched controls without changing the paired device.
%w[Standard Widescreen].each do |size|
  base = load_profile(File.join(source,"#{size} Instrument Cluster.yaml"))
  navigation = load_profile(File.join(source,"#{size} Navigation.yaml"))
  keys = (base.keys | navigation.keys).select { |key| base[key] != navigation[key] }
  raise 'Review changed navigation presets' unless keys.sort == %w[carpConfig name] &&
    !base.key?('carpConfig') && navigation.dig('carpConfig','carpIdentifier') == 'Navigation'
  puts "#{size} matched pair verified. Identical stream settings and distinct navigation configuration."
end
